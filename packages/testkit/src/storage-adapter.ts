import type {
  KeyRecord,
  PageRequest,
  Project,
  RecordEventInput,
  StorageAdapter,
} from 'bugtrail-core';
import { beforeAll, describe, expect, it } from 'vitest';

export interface StorageAdapterTestOptions {
  name: string;
  /** Returns an adapter on a migrated database. Data from earlier tests may remain in it. */
  createStorage(): StorageAdapter | Promise<StorageAdapter>;
}

const T0 = Date.UTC(2026, 0, 1);
const hexId = () => crypto.randomUUID().replaceAll('-', '');

/** The behaviour every StorageAdapter must have. Call it from a Vitest test file. */
export function runStorageAdapterTests({ name, createStorage }: StorageAdapterTestOptions): void {
  describe(`StorageAdapter contract: ${name}`, () => {
    let storage: StorageAdapter;
    beforeAll(async () => {
      storage = await createStorage();
    });

    async function newProject(label = 'Shop'): Promise<Project> {
      const project = { id: crypto.randomUUID(), name: label, createdAt: T0 };
      await storage.createProject(project);
      return project;
    }

    interface Overrides {
      issueId?: string;
      eventId?: string;
      occurredAt?: number;
      release?: string;
    }

    function occurrence(projectId: string, overrides: Overrides = {}): RecordEventInput {
      const issueId = overrides.issueId ?? hexId();
      const id = overrides.eventId ?? crypto.randomUUID();
      const occurredAt = overrides.occurredAt ?? T0;
      return {
        issue: {
          id: issueId,
          fingerprint: `fingerprint-${issueId}`,
          type: 'TypeError',
          message: "it's broken; \u{1F41B} -- really",
          culprit: 'submit (checkout.js)',
        },
        event: {
          id,
          projectId,
          occurredAt,
          receivedAt: occurredAt + 5,
          payload: {
            eventId: id,
            timestamp: new Date(occurredAt).toISOString(),
            platform: 'web',
            ...(overrides.release !== undefined && { release: overrides.release }),
            error: { type: 'TypeError', message: 'broken', frames: [{ file: 'a.js', line: 1 }] },
            tags: { feature: 'checkout' },
          },
        },
      };
    }

    async function allPages<T extends { id: string }>(
      load: (page: PageRequest) => Promise<{ items: T[]; next: PageRequest['after'] | null }>,
      limit: number,
    ): Promise<string[]> {
      const ids: string[] = [];
      let after: PageRequest['after'];
      for (let i = 0; i < 20; i++) {
        const page = await load(after ? { limit, after } : { limit });
        expect(page.items.length).toBeLessThanOrEqual(limit);
        ids.push(...page.items.map((item) => item.id));
        if (!page.next) return ids;
        after = page.next;
      }
      throw new Error('Paging did not end');
    }

    it('accepts an up-to-date schema', async () => {
      await expect(storage.checkSchema()).resolves.toBeUndefined();
    });

    it('lists only the requested projects', async () => {
      const [a, b] = [await newProject('A'), await newProject('B')];
      await newProject('C');
      const listed = await storage.listProjects([a.id, b.id, 'missing']);
      expect(listed).toHaveLength(2);
      expect(listed).toEqual(expect.arrayContaining([a, b]));
      expect(await storage.listProjects([])).toEqual([]);
    });

    it('finds a key by its hash, with every field intact', async () => {
      const project = await newProject();
      const key: KeyRecord = {
        id: crypto.randomUUID(),
        type: 'ingest',
        name: 'web',
        hash: hexId(),
        projectIds: [project.id],
        allowedOrigins: ['https://shop.example.com'],
        createdAt: T0,
        expiresAt: T0 + 1,
        revokedAt: T0 + 2,
      };
      const open: KeyRecord = {
        ...key,
        id: crypto.randomUUID(),
        type: 'read',
        hash: hexId(),
        allowedOrigins: null,
        expiresAt: null,
        revokedAt: null,
      };
      await storage.createKey(key);
      await storage.createKey(open);
      expect(await storage.findKeyByHash(key.hash)).toEqual(key);
      expect(await storage.findKeyByHash(open.hash)).toEqual(open);
      expect(await storage.findKeyByHash('unknown')).toBeNull();
    });

    it('creates an issue from its first event', async () => {
      const project = await newProject();
      const input = occurrence(project.id, { release: '1.0.0' });
      expect(await storage.recordEvent(input)).toEqual({ duplicate: false });

      expect(await storage.getIssue(input.issue.id)).toEqual({
        ...input.issue,
        projectId: project.id,
        status: 'open',
        platform: 'web',
        firstRelease: '1.0.0',
        lastRelease: '1.0.0',
        firstSeen: T0,
        lastSeen: T0,
        eventCount: 1,
      });
      expect(await storage.getEvent(input.event.id, [project.id])).toEqual({
        ...input.event,
        issueId: input.issue.id,
      });
    });

    it('adds later events to the issue, whatever order they arrive in', async () => {
      const project = await newProject();
      const issueId = hexId();
      const at = (occurredAt: number, release: string) =>
        storage.recordEvent(occurrence(project.id, { issueId, occurredAt, release }));
      await at(T0 + 100, '2.0.0');
      await at(T0 + 300, '3.0.0');
      await at(T0 + 50, '1.0.0');

      expect(await storage.getIssue(issueId)).toMatchObject({
        eventCount: 3,
        firstSeen: T0 + 50,
        lastSeen: T0 + 300,
        firstRelease: '1.0.0',
        lastRelease: '3.0.0',
      });
    });

    it('ignores an event ID the project already has', async () => {
      const project = await newProject();
      const input = occurrence(project.id);
      await storage.recordEvent(input);
      const retry = { ...input, event: { ...input.event, occurredAt: T0 + 999 } };
      expect(await storage.recordEvent(retry)).toEqual({ duplicate: true });
      expect(await storage.getIssue(input.issue.id)).toMatchObject({ eventCount: 1, lastSeen: T0 });

      // Grouping rules may have changed between tries; no empty issue may appear.
      const regrouped = occurrence(project.id, { eventId: input.event.id });
      expect(await storage.recordEvent(regrouped)).toEqual({ duplicate: true });
      expect(await storage.getIssue(regrouped.issue.id)).toBeNull();
    });

    it('counts concurrent events exactly once each', async () => {
      const project = await newProject();
      const issueId = hexId();
      const inputs = Array.from({ length: 10 }, () => occurrence(project.id, { issueId }));
      const results = await Promise.all([...inputs, ...inputs].map((i) => storage.recordEvent(i)));
      expect(results.filter((r) => r.duplicate)).toHaveLength(10);
      expect(await storage.getIssue(issueId)).toMatchObject({ eventCount: 10 });
    });

    it('keeps projects apart, even when they share an event ID', async () => {
      const [a, b] = [await newProject('A'), await newProject('B')];
      const inA = occurrence(a.id);
      const inB = occurrence(b.id, { eventId: inA.event.id });
      expect(await storage.recordEvent(inA)).toEqual({ duplicate: false });
      expect(await storage.recordEvent(inB)).toEqual({ duplicate: false });

      expect((await storage.listIssues(a.id, { limit: 10 })).items.map((i) => i.id)).toEqual([
        inA.issue.id,
      ]);
      expect((await storage.getEvent(inA.event.id, [a.id]))?.projectId).toBe(a.id);
      expect((await storage.getEvent(inA.event.id, [b.id]))?.projectId).toBe(b.id);
      expect(await storage.getEvent(inA.event.id, [])).toBeNull();
    });

    it('pages issues by last seen, newest first, without gaps on equal times', async () => {
      const project = await newProject();
      const times = [T0, T0 + 1, T0 + 1, T0 + 1, T0 + 2];
      const inputs = times.map((occurredAt) => occurrence(project.id, { occurredAt }));
      for (const input of inputs) await storage.recordEvent(input);

      const ids = await allPages((page) => storage.listIssues(project.id, page), 2);
      expect(ids).toHaveLength(5);
      expect(new Set(ids)).toEqual(new Set(inputs.map((i) => i.issue.id)));
      expect(ids[0]).toBe(inputs[4]?.issue.id);
      expect(ids[4]).toBe(inputs[0]?.issue.id);
    });

    it('pages the events of one issue, newest first', async () => {
      const project = await newProject();
      const issueId = hexId();
      const inputs = [0, 1, 1, 2].map((offset) =>
        occurrence(project.id, { issueId, occurredAt: T0 + offset }),
      );
      for (const input of inputs) await storage.recordEvent(input);
      await storage.recordEvent(occurrence(project.id));

      const ids = await allPages((page) => storage.listEvents(issueId, page), 2);
      expect(ids).toHaveLength(4);
      expect(new Set(ids)).toEqual(new Set(inputs.map((i) => i.event.id)));
      expect(ids[0]).toBe(inputs[3]?.event.id);
    });

    it('returns null for an unknown issue', async () => {
      expect(await storage.getIssue('missing')).toBeNull();
    });
  });
}
