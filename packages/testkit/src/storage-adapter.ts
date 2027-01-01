import type {
  AlertChannel,
  IssueQuery,
  KeyRecord,
  NewStatusChange,
  PageRequest,
  Project,
  RecordEventInput,
  StorageAdapter,
  User,
} from 'bugtrail-core';
import { beforeAll, describe, expect, it } from 'vitest';

export interface StorageAdapterTestOptions {
  name: string;
  /** Returns an adapter on a migrated database. Data from earlier tests may remain in it. */
  createStorage(): StorageAdapter | Promise<StorageAdapter>;
}

const T0 = Date.UTC(2026, 0, 1);
const DAY_MS = 86_400_000;
const hexId = () => crypto.randomUUID().replaceAll('-', '');

/** The behaviour every StorageAdapter must have. Call it from a Vitest test file. */
export function runStorageAdapterTests({ name, createStorage }: StorageAdapterTestOptions): void {
  describe(`StorageAdapter contract: ${name}`, () => {
    let storage: StorageAdapter;
    beforeAll(async () => {
      storage = await createStorage();
    });

    const record = async (input: RecordEventInput) => (await storage.recordEvent(input)).result;

    async function newProject(label = 'Shop'): Promise<Project> {
      const project = { id: crypto.randomUUID(), name: label, createdAt: T0 };
      await storage.createProject(project);
      return project;
    }

    interface Overrides {
      issueId?: string;
      eventId?: string;
      occurredAt?: number;
      receivedAt?: number;
      release?: string;
      maxEventsPerDay?: number;
      contentHash?: string;
      person?: string;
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
          receivedAt: overrides.receivedAt ?? occurredAt + 5,
          payload: {
            eventId: id,
            timestamp: new Date(occurredAt).toISOString(),
            platform: 'web',
            ...(overrides.release !== undefined && { release: overrides.release }),
            error: { type: 'TypeError', message: 'broken', frames: [{ file: 'a.js', line: 1 }] },
            tags: { feature: 'checkout' },
          },
        },
        person: overrides.person ?? null,
        maxEventsPerDay: overrides.maxEventsPerDay ?? 1000,
        contentHash: overrides.contentHash ?? null,
        repeatWindowMs: 60_000,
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
      const everything = (await storage.listProjects('all')).map((project) => project.id);
      expect(everything).toEqual(expect.arrayContaining([a.id, b.id]));
      expect(everything.length).toBeGreaterThanOrEqual(3);
    });

    it('remembers which database a project keeps its errors in', async () => {
      const project = { id: crypto.randomUUID(), name: 'Far', createdAt: T0, database: 'shop' };
      await storage.createProject(project);
      expect(await storage.listProjects([project.id])).toEqual([project]);
      const plain = await newProject('Near');
      expect(await storage.listProjects([plain.id])).toEqual([plain]);
    });

    it('finds a key by its hash, with every field intact', async () => {
      const project = await newProject();
      const key: KeyRecord = {
        id: crypto.randomUUID(),
        type: 'ingest',
        name: 'web',
        hash: hexId(),
        publicKey: 'bt_ingest_public',
        projectIds: [project.id],
        allowedOrigins: ['https://shop.example.com'],
        allowedApps: ['com.example.shop'],
        permissions: null,
        createdAt: T0,
        expiresAt: T0 + 1,
        revokedAt: T0 + 2,
      };
      const open: KeyRecord = {
        ...key,
        id: crypto.randomUUID(),
        type: 'read',
        hash: hexId(),
        publicKey: null,
        allowedOrigins: null,
        allowedApps: null,
        permissions: null,
        expiresAt: null,
        revokedAt: null,
      };
      await storage.createKey(key);
      await storage.createKey(open);
      expect(await storage.findKeyByHash(key.hash)).toEqual(key);
      expect(await storage.findKeyByHash(open.hash)).toEqual(open);
      expect(await storage.findKeyByHash('unknown')).toBeNull();
    });

    it('lists keys and revokes one of them once', async () => {
      const project = await newProject();
      const newKey = (createdAt: number): KeyRecord => ({
        id: crypto.randomUUID(),
        type: 'ingest',
        name: 'web',
        hash: hexId(),
        publicKey: null,
        projectIds: [project.id],
        allowedOrigins: null,
        allowedApps: null,
        permissions: null,
        createdAt,
        expiresAt: null,
        revokedAt: null,
      });
      const [newer, older] = [newKey(T0 + 1), newKey(T0)];
      await storage.createKey(newer);
      await storage.createKey(older);
      const own = async () =>
        (await storage.listKeys()).filter((key) => key.projectIds.includes(project.id));
      expect(await own()).toEqual([older, newer]);

      expect(await storage.revokeKey(older.id, T0 + 5)).toBe(true);
      expect(await storage.revokeKey(older.id, T0 + 9)).toBe(false);
      expect(await storage.revokeKey('missing', T0)).toBe(false);
      expect(await own()).toEqual([{ ...older, revokedAt: T0 + 5 }, newer]);
    });

    it('keeps what an agent key may do, and lets it cover one more project', async () => {
      const [first, second] = [await newProject(), await newProject('Second')];
      const hash = hexId();
      const key: KeyRecord = {
        id: crypto.randomUUID(),
        type: 'agent',
        name: 'claude',
        hash,
        publicKey: null,
        projectIds: [first.id],
        allowedOrigins: null,
        allowedApps: null,
        permissions: ['read', 'setup'],
        createdAt: T0,
        expiresAt: null,
        revokedAt: null,
      };
      await storage.createKey(key);
      expect(await storage.findKeyByHash(hash)).toEqual(key);
      await storage.addKeyProject(key.id, second.id);
      await storage.addKeyProject(key.id, second.id);
      expect(await storage.findKeyByHash(hash)).toMatchObject({
        projectIds: [first.id, second.id],
      });
      const reader = { ...key, id: crypto.randomUUID(), hash: hexId(), projectIds: [second.id] };
      await storage.createKey({ ...reader, permissions: ['read', 'triage'] });
      // Deleting its projects leaves only an agent key that may set up new ones.
      while (!(await storage.deleteProject(first.id, 10)));
      while (!(await storage.deleteProject(second.id, 10)));
      expect(await storage.findKeyByHash(hash)).toMatchObject({ projectIds: [] });
      expect(await storage.findKeyByHash(reader.hash)).toBeNull();
    });

    it('creates an issue from its first event', async () => {
      const project = await newProject();
      const input = occurrence(project.id, { release: '1.0.0' });
      expect(await record(input)).toBe('stored');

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
        userCount: 0,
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
        record(occurrence(project.id, { issueId, occurredAt, release }));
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
      await record(input);
      const retry = { ...input, event: { ...input.event, occurredAt: T0 + 999 } };
      expect(await record(retry)).toBe('duplicate');
      expect(await storage.getIssue(input.issue.id)).toMatchObject({ eventCount: 1, lastSeen: T0 });

      // Grouping rules may have changed between tries; no empty issue may appear.
      const regrouped = occurrence(project.id, { eventId: input.event.id });
      expect(await record(regrouped)).toBe('duplicate');
      expect(await storage.getIssue(regrouped.issue.id)).toBeNull();
    });

    it('counts concurrent events exactly once each', async () => {
      const project = await newProject();
      const issueId = hexId();
      const inputs = Array.from({ length: 10 }, () => occurrence(project.id, { issueId }));
      const results = await Promise.all([...inputs, ...inputs].map((i) => record(i)));
      expect(results.filter((r) => r === 'duplicate')).toHaveLength(10);
      expect(await storage.getIssue(issueId)).toMatchObject({ eventCount: 10 });
    });

    it('keeps projects apart, even when they share an event ID', async () => {
      const [a, b] = [await newProject('A'), await newProject('B')];
      const inA = occurrence(a.id);
      const inB = occurrence(b.id, { eventId: inA.event.id });
      expect(await record(inA)).toBe('stored');
      expect(await record(inB)).toBe('stored');

      expect((await storage.listIssues(a.id, { limit: 10 })).items.map((i) => i.id)).toEqual([
        inA.issue.id,
      ]);
      expect((await storage.getEvent(inA.event.id, [a.id]))?.projectId).toBe(a.id);
      expect((await storage.getEvent(inA.event.id, [b.id]))?.projectId).toBe(b.id);
      expect(await storage.getEvent(inA.event.id, [])).toBeNull();
      expect(await storage.getEvent(inA.event.id, 'all')).not.toBeNull();
    });

    it('pages issues by last seen, newest first, without gaps on equal times', async () => {
      const project = await newProject();
      const times = [T0, T0 + 1, T0 + 1, T0 + 1, T0 + 2];
      const inputs = times.map((occurredAt) => occurrence(project.id, { occurredAt }));
      for (const input of inputs) await record(input);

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
      for (const input of inputs) await record(input);
      await record(occurrence(project.id));

      const ids = await allPages((page) => storage.listEvents(issueId, page), 2);
      expect(ids).toHaveLength(4);
      expect(new Set(ids)).toEqual(new Set(inputs.map((i) => i.event.id)));
      expect(ids[0]).toBe(inputs[3]?.event.id);
    });

    it('stops storing at the daily quota, and starts again the next day', async () => {
      const [a, b] = [await newProject('A'), await newProject('B')];
      const today = Math.floor(T0 / DAY_MS);
      const quota = { maxEventsPerDay: 2 };
      const first = occurrence(a.id, quota);
      expect(await record(first)).toBe('stored');
      expect(await record(occurrence(a.id, quota))).toBe('stored');

      const extra = occurrence(a.id, quota);
      expect(await record(extra)).toBe('over_quota');
      expect(await storage.getEvent(extra.event.id, [a.id])).toBeNull();
      expect(await storage.getIssue(extra.issue.id)).toBeNull();
      // An existing issue must not count an event that was not stored.
      const onKnownIssue = occurrence(a.id, { ...quota, issueId: first.issue.id });
      expect(await record(onKnownIssue)).toBe('over_quota');
      expect(await storage.getIssue(first.issue.id)).toMatchObject({ eventCount: 1 });

      expect(await record(first)).toBe('duplicate');
      expect(await storage.getUsage(a.id, today)).toEqual({
        stored: 2,
        repeated: 0,
        dropped: 0,
        sampled: 0,
      });
      expect(await record(occurrence(b.id, quota))).toBe('stored');
      const tomorrow = occurrence(a.id, { ...quota, occurredAt: T0 + DAY_MS });
      expect(await record(tomorrow)).toBe('stored');
    });

    it('never passes the quota with concurrent events', async () => {
      const project = await newProject();
      const inputs = Array.from({ length: 10 }, () =>
        occurrence(project.id, { maxEventsPerDay: 4 }),
      );
      const results = await Promise.all(inputs.map((input) => record(input)));
      expect(results.filter((result) => result === 'stored')).toHaveLength(4);
      expect((await storage.listIssues(project.id, { limit: 20 })).items).toHaveLength(4);
    });

    it('counts dropped events next to stored ones', async () => {
      const project = await newProject();
      const today = Math.floor(T0 / DAY_MS);
      expect(await storage.getUsage(project.id, today)).toEqual({
        stored: 0,
        repeated: 0,
        dropped: 0,
        sampled: 0,
      });
      await storage.addDropped(project.id, today, 3);
      await record(occurrence(project.id));
      await storage.addDropped(project.id, today, 4);
      expect(await storage.getUsage(project.id, today)).toEqual({
        stored: 1,
        repeated: 0,
        dropped: 7,
        sampled: 0,
      });
    });

    it('counts an identical recent event without storing it again', async () => {
      const [a, b] = [await newProject('A'), await newProject('B')];
      const same = { issueId: hexId(), contentHash: 'same' };
      const at = (offset: number) => occurrence(a.id, { ...same, occurredAt: T0 + offset });
      expect(await record(at(0))).toBe('stored');
      const repeat = at(60_000);
      expect(await record(repeat)).toBe('repeated');
      expect(await record(repeat)).toBe('duplicate');
      expect(await storage.getEvent(repeat.event.id, [a.id])).toBeNull();
      expect(await storage.getIssue(same.issueId)).toMatchObject({
        eventCount: 2,
        lastSeen: T0 + 60_000,
      });

      // Outside the window of the last stored event, the next one is stored again.
      expect(await record(at(60_001))).toBe('stored');
      const other = occurrence(a.id, { ...same, contentHash: 'other', occurredAt: T0 });
      expect(await record(other)).toBe('stored');
      const elsewhere = occurrence(b.id, { contentHash: 'same', occurredAt: T0 });
      expect(await record(elsewhere)).toBe('stored');
      expect(await storage.getUsage(a.id, Math.floor(T0 / DAY_MS))).toEqual({
        stored: 3,
        repeated: 1,
        dropped: 0,
        sampled: 0,
      });
    });

    it('gives repeats a daily quota of their own', async () => {
      const project = await newProject();
      const loop = { issueId: hexId(), contentHash: 'loop', maxEventsPerDay: 2 };
      const results = [];
      for (let i = 0; i < 4; i++) {
        results.push(await record(occurrence(project.id, loop)));
      }
      expect(results).toEqual(['stored', 'repeated', 'repeated', 'over_repeat_quota']);
      expect(await storage.getIssue(loop.issueId)).toMatchObject({ eventCount: 3 });

      const real = occurrence(project.id, { contentHash: 'real', maxEventsPerDay: 2 });
      expect(await record(real)).toBe('stored');
      const extra = occurrence(project.id, { contentHash: 'extra', maxEventsPerDay: 2 });
      expect(await record(extra)).toBe('over_quota');
    });

    it('stores one of several identical events that arrive together', async () => {
      const project = await newProject();
      const loop = { issueId: hexId(), contentHash: 'together' };
      const inputs = Array.from({ length: 8 }, () => occurrence(project.id, loop));
      const results = await Promise.all([...inputs, ...inputs].map((i) => record(i)));
      const count = (result: string) => results.filter((r) => r === result).length;
      expect([count('stored'), count('repeated'), count('duplicate')]).toEqual([1, 7, 8]);
      expect(await storage.getIssue(loop.issueId)).toMatchObject({ eventCount: 8 });
    });

    it('deletes old events in batches, then the issues they leave empty', async () => {
      const project = await newProject();
      const old = T0 - 100 * DAY_MS;
      const expired = [0, 1, 2].map((n) => occurrence(project.id, { occurredAt: old + n }));
      const recent = occurrence(project.id);
      // Reported late by a device that was offline: the event is new although the error is old.
      const late = occurrence(project.id, { occurredAt: old, receivedAt: T0 });
      for (const input of [...expired, recent, late]) await record(input);

      // Old enough to lose its events, but not yet to be deleted itself.
      const request = {
        now: T0,
        eventsBefore: T0 - 30 * DAY_MS,
        issuesBefore: old - DAY_MS,
        limit: 2,
      };
      expect(await storage.deleteExpired(request)).toEqual({ events: 2, issues: 0 });
      expect(await storage.deleteExpired(request)).toEqual({ events: 1, issues: 0 });
      expect(await storage.deleteExpired(request)).toEqual({ events: 0, issues: 0 });
      const emptied = expired[0]?.issue.id ?? '';
      expect(await storage.getIssue(emptied)).toMatchObject({ eventCount: 1 });
      expect((await storage.listEvents(emptied, { limit: 5 })).items).toEqual([]);

      const later = { ...request, issuesBefore: T0 - 90 * DAY_MS, limit: 10 };
      expect(await storage.deleteExpired(later)).toEqual({ events: 0, issues: 3 });
      const left = (await storage.listIssues(project.id, { limit: 10 })).items.map((i) => i.id);
      expect(new Set(left)).toEqual(new Set([recent.issue.id, late.issue.id]));
      expect(await storage.getEvent(late.event.id, [project.id])).not.toBeNull();
    });

    it('keeps the limits of each project', async () => {
      const project = await newProject();
      const listed = async () =>
        (await storage.listProjectLimits()).filter((row) => row.projectId === project.id);
      expect(await storage.getProjectLimits(project.id)).toEqual({});
      expect(await storage.getProjectLimits(crypto.randomUUID())).toBeNull();
      expect(await listed()).toEqual([]);

      const own = {
        maxEventsPerDay: 9,
        eventDays: 3,
        samplePercent: 25,
        storeUserId: false,
        storeIp: true,
      };
      await storage.setProjectLimits(project.id, own);
      expect(await storage.getProjectLimits(project.id)).toEqual(own);
      expect(await listed()).toEqual([{ projectId: project.id, ...own }]);
      await storage.setProjectLimits(project.id, { eventDays: 90 });
      expect(await storage.getProjectLimits(project.id)).toEqual({ eventDays: 90 });
    });

    it('counts events that apps gave up on, by platform', async () => {
      const [project, gone] = [await newProject(), await newProject('Gone')];
      const day = Math.floor(T0 / DAY_MS) - 500;
      await storage.addLost(project.id, day, 'web', 2);
      await storage.addLost(project.id, day, 'web', 3);
      await storage.addLost(project.id, day + 1, 'web', 1);
      await storage.addLost(project.id, day + 1, 'android', 9);
      await storage.addLost(gone.id, day, 'web', 4);
      const since = async (from: number, id = project.id) =>
        (await storage.listLost(from))
          .filter((row) => row.projectId === id)
          .map(({ platform, count }) => [platform, count]);
      expect(await since(day)).toEqual([
        ['android', 9],
        ['web', 6],
      ]);
      expect(await since(day + 1)).toEqual([
        ['android', 9],
        ['web', 1],
      ]);

      while (!(await storage.deleteProject(gone.id, 10)));
      await storage.addLost(gone.id, day, 'web', 4);
      expect(await since(day, gone.id)).toEqual([]);
      await storage.deleteOldCounts((day + 1) * 24);
      expect(await since(day)).toEqual([
        ['android', 9],
        ['web', 1],
      ]);
    });

    it('says which event created the issue', async () => {
      const project = await newProject();
      const first = occurrence(project.id);
      const isNew = async (input: RecordEventInput) => (await storage.recordEvent(input)).isNew;
      const again = occurrence(project.id, { issueId: first.issue.id });
      expect([await isNew(first), await isNew(first), await isNew(again)]).toEqual([
        true,
        false,
        false,
      ]);
    });

    it('keeps alert channels and counts alerts by the hour', async () => {
      const [project, other] = [await newProject(), await newProject('Other')];
      const channel: AlertChannel = {
        id: crypto.randomUUID(),
        projectId: project.id,
        kind: 'slack',
        name: 'team',
        hint: 'hooks.example.com',
        sealed: 'v1:abc',
        includeMessage: false,
        serviceUrl: 'https://errors.example.com',
        createdAt: T0,
        lastAt: null,
        lastError: null,
      };
      const second = {
        ...channel,
        id: crypto.randomUUID(),
        projectId: other.id,
        createdAt: T0 + 1,
      };
      await storage.createAlertChannel(channel);
      await storage.createAlertChannel(second);
      expect(await storage.listAlertChannels(project.id)).toEqual([channel]);
      expect(await storage.listAlertChannels('all')).toEqual(
        expect.arrayContaining([channel, second]),
      );
      await storage.noteAlertResult(channel.id, T0 + 9, 'no answer');
      expect(await storage.listAlertChannels(project.id)).toMatchObject([
        { lastAt: T0 + 9, lastError: 'no answer' },
      ]);
      expect(await storage.deleteAlertChannel(project.id, second.id)).toBe(false);
      expect(await storage.deleteAlertChannel(project.id, channel.id)).toBe(true);
      expect(await storage.listAlertChannels(project.id)).toEqual([]);

      const hour = Math.floor(T0 / 3_600_000);
      const counts = [];
      for (let i = 0; i < 3; i++) counts.push(await storage.countAlert(project.id, hour));
      counts.push(await storage.countAlert(project.id, hour + 1));
      await storage.countAlert(other.id, hour);
      expect(counts).toEqual([1, 2, 3, 1]);
      expect(await storage.takeHeldAlerts(hour + 1, 1)).toEqual([
        { projectId: project.id, count: 2 },
      ]);
      expect(await storage.takeHeldAlerts(hour + 1, 1)).toEqual([]);
      expect(await storage.countAlert(project.id, hour + 1)).toBe(2);

      while (!(await storage.deleteProject(other.id, 10)));
      expect(await storage.listAlertChannels(other.id)).toEqual([]);
    });

    it('expires events by the age limit of their project', async () => {
      const [usual, short, long] = [await newProject(), await newProject(), await newProject()];
      await storage.setProjectLimits(short.id, { eventDays: 1 });
      await storage.setProjectLimits(long.id, { eventDays: 100 });
      const at = T0 - 10 * DAY_MS;
      const inputs = [usual, short, long].map((p) => occurrence(p.id, { occurredAt: at }));
      for (const input of inputs) await record(input);

      const request = { now: T0, issuesBefore: 0, limit: 1000 };
      const left = () =>
        Promise.all(
          inputs.map(async ({ event }) => (await storage.getEvent(event.id, 'all')) !== null),
        );
      await storage.deleteExpired({ ...request, eventsBefore: T0 - 30 * DAY_MS });
      expect(await left()).toEqual([true, false, true]);
      await storage.deleteExpired({ ...request, eventsBefore: T0 - 5 * DAY_MS });
      expect(await left()).toEqual([false, false, true]);
    });

    it('counts events left out by sampling', async () => {
      const project = await newProject();
      const day = Math.floor(T0 / DAY_MS);
      await storage.addSampled(project.id, day, 3);
      await storage.addSampled(project.id, day, 2);
      expect(await storage.getUsage(project.id, day)).toMatchObject({ stored: 0, sampled: 5 });
    });

    it('deletes a project with all its data, a part at a time', async () => {
      const [gone, kept] = [await newProject('Gone'), await newProject('Kept')];
      const inputs = [0, 1, 2].map((n) => occurrence(gone.id, { occurredAt: T0 + n }));
      const other = occurrence(kept.id);
      for (const input of [...inputs, other]) await record(input);
      const hash = hexId();
      await storage.createKey({
        id: crypto.randomUUID(),
        type: 'ingest',
        name: 'web',
        hash,
        publicKey: null,
        projectIds: [gone.id],
        allowedOrigins: null,
        allowedApps: null,
        permissions: null,
        createdAt: T0,
        expiresAt: null,
        revokedAt: null,
      });

      expect(await storage.deleteProject(gone.id, 2)).toBe(false);
      expect(await storage.findKeyByHash(hash)).toBeNull();
      expect(await storage.deleteProject(gone.id, 2)).toBe(true);

      expect(await storage.listProjects([gone.id, kept.id])).toEqual([kept]);
      expect((await storage.listIssues(gone.id, { limit: 10 })).items).toEqual([]);
      expect(await storage.getEvent(inputs[0]?.event.id ?? '', 'all')).toBeNull();
      expect(await storage.getEvent(other.event.id, 'all')).not.toBeNull();
      expect(await storage.getIssue(other.issue.id)).not.toBeNull();
      // An event that was still queued does not bring anything back.
      expect(await record(occurrence(gone.id))).toBe('no_project');
      expect((await storage.listIssues(gone.id, { limit: 10 })).items).toEqual([]);
    });

    it('finds and deletes the events of one person', async () => {
      const [project, other] = [await newProject(), await newProject('Other')];
      const by = (
        projectId: string,
        more: { userId?: string; installId?: string; message?: string },
        overrides: Overrides = {},
      ) => {
        const input = occurrence(projectId, overrides);
        const { message = 'broken', ...ids } = more;
        Object.assign(input.event.payload, ids, { error: { type: 'TypeError', message } });
        input.issue.message = message;
        return input;
      };
      const shared = hexId();
      const theirs = by(project.id, { userId: 'u1', message: 'No Order 77' }, { issueId: shared });
      const stays = by(project.id, { userId: 'u2', message: 'No order 78' }, { issueId: shared });
      const alone = by(project.id, { userId: 'u1', installId: 'i1' });
      const elsewhere = by(other.id, { userId: 'u1' });
      for (const input of [theirs, stays, alone, elsewhere]) await record(input);
      const stored = async (input: RecordEventInput) =>
        (await storage.getEvent(input.event.id, 'all')) !== null;

      expect(await storage.countEvents(project.id, { userId: 'u1' })).toEqual({
        events: 2,
        issues: 2,
      });
      expect(await storage.countEvents(project.id, { installId: 'i1' })).toMatchObject({
        events: 1,
      });
      expect(await storage.countEvents(project.id, { text: 'ORDER 77' })).toMatchObject({
        events: 1,
      });
      // The words that hold an event together are not its text.
      expect(await storage.countEvents(project.id, { text: 'platform' })).toMatchObject({
        events: 0,
      });
      expect(await storage.countEvents(project.id, { userId: 'u1', to: T0 - 1 })).toMatchObject({
        events: 0,
      });

      const first = await storage.deleteEvents(project.id, { userId: 'u1' }, 1);
      expect(first).toMatchObject({ events: 1, done: false });
      const second = await storage.deleteEvents(project.id, { userId: 'u1' }, 5);
      expect(second).toMatchObject({ events: 1, done: true });
      expect(first.issues + second.issues).toBe(1);
      expect([await stored(theirs), await stored(alone)]).toEqual([false, false]);
      expect([await stored(stays), await stored(elsewhere)]).toEqual([true, true]);
      expect(await storage.getIssue(alone.issue.id)).toBeNull();
      expect(await storage.getIssue(shared)).toMatchObject({
        message: 'No order 78',
        eventCount: 1,
      });
    });

    it('counts each person an issue affected once, and can forget them', async () => {
      const [project, other] = [await newProject(), await newProject('Other')];
      const [issueId, second, elsewhere] = [hexId(), hexId(), hexId()];
      const on = (id: string, person?: string, more: Overrides = {}) =>
        occurrence(id === elsewhere ? other.id : project.id, {
          issueId: id,
          ...(person && { person }),
          ...more,
        });
      const people = async (id: string) => (await storage.getIssue(id))?.userCount;
      const first = on(issueId, 'ada');
      for (const input of [first, first, on(issueId, 'ada'), on(issueId, 'bo'), on(issueId)]) {
        await record(input);
      }
      // A repeat is not stored, but still says who was affected.
      await record(on(issueId, 'cy', { contentHash: 'same' }));
      expect(await record(on(issueId, 'di', { contentHash: 'same' }))).toBe('repeated');
      await record(on(second, 'ada'));
      await record(on(elsewhere, 'ada'));
      expect(await people(issueId)).toBe(4);
      expect(await record(on(issueId, 'ed', { maxEventsPerDay: 1 }))).toBe('over_quota');
      expect(await people(issueId)).toBe(4);

      await storage.forgetPerson(project.id, 'ada');
      await storage.forgetPerson(project.id, 'nobody');
      expect([await people(issueId), await people(second), await people(elsewhere)]).toEqual([
        3, 0, 1,
      ]);
      await record(on(issueId, 'ada'));
      expect(await people(issueId)).toBe(4);
    });

    it('deletes the oldest events of all projects to make room', async () => {
      if (!storage.deleteOldestEvents) return;
      const projects = [await newProject(), await newProject('Other')];
      // Older than anything another test stores, so these go first.
      const inputs = [3, 1, 2].map((time) =>
        occurrence(projects[time % 2]?.id ?? '', { occurredAt: time, receivedAt: time }),
      );
      for (const input of inputs) await record(input);

      const deleted = await storage.deleteOldestEvents(2);
      expect(deleted.events).toBe(2);
      const size = await storage.getDatabaseSize?.();
      expect(deleted.bytes === null || (size !== null && deleted.bytes > 0)).toBe(true);

      const left = await Promise.all(
        inputs.map(async ({ event }) => (await storage.getEvent(event.id, 'all')) !== null),
      );
      expect(left).toEqual([true, false, false]);
      // The issues keep their counts.
      const emptied = await storage.getIssue(inputs[1]?.issue.id ?? '');
      expect(emptied).toMatchObject({ eventCount: 1 });
    });

    it('finds the part of a source map that covers a position', async () => {
      const project = await newProject();
      const other = await newProject('Other');
      const save = (file: string, label: string, projectId = project.id, uploadedAt = T0) =>
        storage.saveSourceMap({
          id: crypto.randomUUID(),
          projectId,
          release: '1.0.0',
          file,
          uploadedAt,
          parts: [
            { line: 1, column: 0, data: `${label} a` },
            { line: 1, column: 500, data: `${label} b` },
            { line: 3, column: 10, data: `${label} c` },
          ],
        });
      await save('app.js', 'root');
      await save('assets/app.js', 'old');
      await save('assets/app.js', 'assets');
      await save('app.js', 'other', other.id);

      const files = ['assets/app.js', 'app.js'];
      const query = {
        projectId: project.id,
        release: '1.0.0',
        at: T0,
        positions: [
          { files, line: 1, column: 499 },
          { files, line: 1, column: 500 },
          { files, line: 3, column: 9 },
          { files: ['x/app.js', 'app.js'], line: 9, column: 0 },
          { files: ['missing.js'], line: 1, column: 0 },
        ],
      };
      expect(await storage.findSourceMapParts(query)).toEqual([
        'assets a',
        'assets b',
        'assets b',
        'root c',
        null,
      ]);
      const none = [null, null, null, null, null];
      expect(await storage.findSourceMapParts({ ...query, release: '2' })).toEqual(none);
      expect(await storage.listSourceMaps(project.id)).toEqual([
        { release: '1.0.0', files: 2, bytes: 42, uploadedAt: T0 },
      ]);

      expect(await storage.deleteSourceMaps(project.id, '1.0.0')).toBe(2);
      expect(await storage.findSourceMapParts(query)).toEqual(none);
      expect(await storage.listSourceMaps(project.id)).toEqual([]);
      expect(await storage.deleteSourceMaps(other.id, '1.0.0')).toBe(1);
    });

    it('deletes source maps that nothing has used for long', async () => {
      const project = await newProject();
      const old = T0 - 100 * DAY_MS;
      const position = { line: 1, column: 0 };
      for (const file of ['used.js', 'unused.js']) {
        const parts = [{ ...position, data: file }];
        const map = { id: crypto.randomUUID(), projectId: project.id, release: '1', file };
        await storage.saveSourceMap({ ...map, uploadedAt: old, parts });
      }
      const find = (file: string) =>
        storage.findSourceMapParts({
          projectId: project.id,
          release: '1',
          at: T0,
          positions: [{ files: [file], ...position }],
        });
      expect(await find('used.js')).toEqual(['used.js']);
      const issuesBefore = T0 - 90 * DAY_MS;
      await storage.deleteExpired({ now: T0, eventsBefore: issuesBefore, issuesBefore, limit: 10 });
      expect(await find('used.js')).toEqual(['used.js']);
      expect(await find('unused.js')).toEqual([null]);
    });

    describe('charts and filters', () => {
      const HOUR_MS = 3_600_000;
      const hour0 = T0 / HOUR_MS;

      it('counts events by hour, repeats included', async () => {
        const project = await newProject();
        const issueId = hexId();
        const at = (hours: number, contentHash?: string) =>
          record(
            occurrence(project.id, {
              issueId,
              occurredAt: T0 + hours * HOUR_MS,
              ...(contentHash && { contentHash }),
            }),
          );
        for (const hours of [0, 1, 5]) await at(hours);
        await at(6, 'same');
        await at(6, 'same');
        const byBucket = <T extends { bucket: number }>(rows: T[]) =>
          rows.sort((a, b) => a.bucket - b.bucket);
        expect(byBucket(await storage.getIssueTrends([issueId, 'other'], hour0, 3))).toEqual([
          { issueId, bucket: 0, count: 2 },
          { issueId, bucket: 1, count: 1 },
          { issueId, bucket: 2, count: 2 },
        ]);
        expect(await storage.getProjectTrend(project.id, hour0 + 6, 1)).toEqual([
          { platform: 'web', bucket: 0, count: 2 },
        ]);
      });

      it('filters, searches and sorts issues', async () => {
        const project = await newProject();
        const add = async (message: string, options: Overrides & { times?: number }) => {
          const issueId = hexId();
          for (let i = 0; i < (options.times ?? 1); i++) {
            const input = occurrence(project.id, { issueId, ...options });
            input.issue.message = message;
            if (message === 'Cart 100% full') input.event.payload.environment = 'staging';
            await record(input);
          }
          return issueId;
        };
        const cart = await add('Cart 100% full', {
          occurredAt: T0 + 1,
          release: '1.0.0',
          times: 3,
        });
        const login = await add('Login failed', { occurredAt: T0 + 2, release: '2.0.0' });
        const change = { id: hexId(), issueId: login, to: 'ignored', at: T0, by: null, note: null };
        await storage.changeStatuses(project.id, [change]);

        const find = async (query: Partial<IssueQuery>) =>
          (await storage.listIssues(project.id, { limit: 10, ...query })).items.map((i) => i.id);
        expect(await find({})).toEqual([login, cart]);
        expect(await find({ sort: 'eventCount' })).toEqual([cart, login]);
        expect(await find({ statuses: ['open', 'regressed'] })).toEqual([cart]);
        expect(await find({ statuses: [] })).toEqual([]);
        expect(await find({ platform: 'android' })).toEqual([]);
        expect(await find({ release: '2.0.0' })).toEqual([login]);
        expect(await find({ environment: 'staging' })).toEqual([cart]);
        expect(await find({ text: '100% F' })).toEqual([cart]);
        expect(await find({ text: 'typeerror: login' })).toEqual([login]);
        expect(await find({ text: '_' })).toEqual([]);

        expect(await storage.listFacets(project.id)).toEqual({
          releases: ['2.0.0', '1.0.0'],
          environments: ['staging'],
        });
        expect((await storage.listIssueFacets(cart)).releases).toEqual(['1.0.0']);
        const counts = await storage.countByStatus([project.id]);
        expect(counts).toHaveLength(2);
        expect(counts).toContainEqual({ projectId: project.id, status: 'ignored', count: 1 });
        expect(await storage.countByStatus('all')).toEqual(expect.arrayContaining(counts));
      });

      it('pages through issues sorted by count', async () => {
        const project = await newProject();
        for (const times of [3, 1, 2, 2]) {
          const issueId = hexId();
          for (let i = 0; i < times; i++) await record(occurrence(project.id, { issueId }));
        }
        const load = (page: PageRequest) =>
          storage.listIssues(project.id, { ...page, sort: 'eventCount' });
        const ids = await allPages(load, 1);
        expect(new Set(ids).size).toBe(4);
        const counts = await Promise.all(ids.map((id) => storage.getIssue(id)));
        expect(counts.map((issue) => issue?.eventCount)).toEqual([3, 2, 2, 1]);
      });

      it('reports the size of the database, when it can', async () => {
        const bytes = await storage.getDatabaseSize?.();
        if (bytes === undefined || bytes === null) return;
        expect(Number.isInteger(bytes) && bytes > 0).toBe(true);
      });

      it('keeps usage, failures and notes for the health page', async () => {
        const project = await newProject();
        await record(occurrence(project.id));
        expect(await storage.listUsage(Math.floor(T0 / DAY_MS))).toContainEqual({
          projectId: project.id,
          stored: 1,
          repeated: 0,
          dropped: 0,
          sampled: 0,
        });
        await storage.addFailures(hour0, 2);
        await storage.addFailures(hour0, 3);
        expect(await storage.listFailures(hour0)).toEqual([{ hour: hour0, count: 5 }]);
        expect(await storage.listFailures(hour0 + 1)).toEqual([]);
        const key = hexId();
        expect(await storage.getMeta(key)).toBeNull();
        await storage.setMeta(key, 'a');
        await storage.setMeta(key, 'b');
        expect(await storage.getMeta(key)).toBe('b');

        await storage.deleteOldCounts(hour0 + 1);
        expect(await storage.listFailures(0)).toEqual([]);
        expect(await storage.getProjectTrend(project.id, 0, 1)).toEqual([]);
      });
    });

    describe('statuses', () => {
      const change = (issueId: string, to: string, extra: Partial<NewStatusChange> = {}) => ({
        id: crypto.randomUUID(),
        issueId,
        to,
        at: T0 + 10,
        by: 'Sam',
        note: null,
        ...extra,
      });
      async function newIssue(release = '1.0.0') {
        const project = await newProject();
        const input = occurrence(project.id, { release });
        await record(input);
        return { projectId: project.id, issueId: input.issue.id, input };
      }
      const statusOf = async (issueId: string) => (await storage.getIssue(issueId))?.status;

      it('changes a status, keeps the history and undoes the latest change', async () => {
        const { projectId, issueId } = await newIssue();
        const first = change(issueId, 'progress', { note: 'on it' });
        const second = change(issueId, 'resolved', { at: T0 + 20, by: null });
        expect(await storage.changeStatuses(projectId, [first])).toEqual([first.id]);
        expect(await storage.changeStatuses(projectId, [second])).toEqual([second.id]);
        expect(await storage.listStatusChanges(issueId)).toEqual([
          { ...second, from: 'progress' },
          { ...first, from: 'open' },
        ]);

        expect(await storage.undoStatusChange(issueId, first.id, T0 + 30)).toBe(false);
        expect(await storage.undoStatusChange(issueId, second.id, T0 + 30)).toBe(true);
        expect(await storage.undoStatusChange(issueId, second.id, T0 + 30)).toBe(false);
        expect(await statusOf(issueId)).toBe('progress');
        expect(await storage.listStatusChanges(issueId)).toHaveLength(1);
      });

      it('skips changes that do not apply', async () => {
        const { projectId, issueId } = await newIssue();
        const other = await newIssue();
        const changes = [
          change(issueId, 'open'),
          change(issueId, 'regressed', { onlyFrom: 'resolved' }),
          change('missing', 'resolved'),
          change(other.issueId, 'resolved'),
        ];
        expect(await storage.changeStatuses(projectId, changes)).toEqual([]);
        expect(await storage.changeStatuses(projectId, [])).toEqual([]);
        expect(await statusOf(issueId)).toBe('open');
        expect(await statusOf(other.issueId)).toBe('open');
        expect(await storage.listStatusChanges(issueId)).toEqual([]);
      });

      it('tells whoever records an event about the resolution', async () => {
        const { projectId, issueId, input } = await newIssue('1.0.0');
        const again = (release: string, occurredAt: number) =>
          storage.recordEvent(occurrence(projectId, { issueId, release, occurredAt }));
        expect((await storage.recordEvent(input)).issue).toEqual({
          status: 'open',
          resolvedAt: null,
          resolvedRelease: null,
          releaseFirstSeen: T0 + 5,
        });
        await storage.changeStatuses(projectId, [change(issueId, 'resolved')]);
        expect((await again('2.0.0', T0 + 50)).issue).toEqual({
          status: 'resolved',
          resolvedAt: T0 + 10,
          resolvedRelease: '1.0.0',
          releaseFirstSeen: T0 + 55,
        });
      });

      it("keeps a team's own statuses while an issue has them", async () => {
        const { projectId, issueId } = await newIssue();
        const status = { projectId, id: 'custom-1', label: 'Waiting', color: 1, position: 2 };
        await storage.saveStatus(status);
        await storage.saveStatus({ ...status, id: 'open', label: 'New', color: null, position: 0 });
        await storage.saveStatus({ ...status, label: 'On hold' });
        expect((await storage.listStatuses(projectId)).map((s) => s.label)).toEqual([
          'New',
          'On hold',
        ]);
        await storage.changeStatuses(projectId, [change(issueId, 'custom-1')]);
        expect(await storage.deleteStatus(projectId, 'custom-1')).toBe(false);
        await storage.changeStatuses(projectId, [change(issueId, 'open')]);
        expect(await storage.deleteStatus(projectId, 'custom-1')).toBe(true);
        expect(await storage.listStatuses(projectId)).toHaveLength(1);
      });
    });

    describe('people', () => {
      const newUser = (overrides: Partial<User> = {}): User => ({
        id: crypto.randomUUID(),
        email: `${hexId()}@example.com`,
        name: 'Sam',
        isOwner: false,
        createdAt: T0,
        passwordHash: null,
        failedLogins: 0,
        lockedUntil: null,
        inviteHash: hexId(),
        inviteExpiresAt: T0 + 1,
        ...overrides,
      });

      it('keeps the first value of a setting', async () => {
        const key = hexId();
        expect(await storage.ensureMeta(key, 'first')).toBe('first');
        expect(await storage.ensureMeta(key, 'second')).toBe('first');
      });

      it('stores, finds, changes and deletes people', async () => {
        const project = await newProject();
        const user = newUser();
        await storage.createUser(user);
        await expect(storage.createUser(newUser({ email: user.email }))).rejects.toThrow();
        expect(await storage.getUser(user.id)).toEqual(user);
        expect(await storage.findUserByEmail(user.email)).toEqual(user);
        expect(await storage.findUserByInvite(user.inviteHash ?? '')).toEqual(user);
        expect(await storage.listUsers()).toContainEqual(user);

        const changed: User = {
          ...user,
          name: 'Alex',
          isOwner: true,
          passwordHash: 'hash',
          failedLogins: 2,
          lockedUntil: T0,
          inviteHash: null,
          inviteExpiresAt: null,
        };
        await storage.updateUser(changed);
        expect(await storage.getUser(user.id)).toEqual(changed);

        const session = { tokenHash: hexId(), userId: user.id, createdAt: T0, expiresAt: T0 + 9 };
        await storage.createSession(session);
        await storage.setRole(project.id, user.id, 'member');
        await storage.deleteUser(user.id);
        expect(await storage.getUser(user.id)).toBeNull();
        expect(await storage.findSession(session.tokenHash)).toBeNull();
        expect(await storage.listMemberships({ projectId: project.id })).toEqual([]);
      });

      it('locks an account after parallel wrong passwords', async () => {
        const user = newUser();
        await storage.createUser(user);
        const fail = () => storage.countFailedLogin(user.id, 3, T0 + 99);
        await Promise.all([fail(), fail()]);
        expect(await storage.getUser(user.id)).toMatchObject({
          failedLogins: 2,
          lockedUntil: null,
        });
        await fail();
        expect(await storage.getUser(user.id)).toMatchObject({
          failedLogins: 0,
          lockedUntil: T0 + 99,
        });
      });

      it('gives one role per project', async () => {
        const [a, b] = [await newProject('A'), await newProject('B')];
        const user = newUser();
        await storage.createUser(user);
        await storage.setRole(a.id, user.id, 'viewer');
        await storage.setRole(a.id, user.id, 'admin');
        await storage.setRole(b.id, user.id, 'member');
        const inA = { projectId: a.id, userId: user.id, role: 'admin' };
        expect(await storage.listMemberships({ projectId: a.id })).toEqual([inA]);
        expect(await storage.listMemberships({ userId: user.id })).toHaveLength(2);
        await storage.setRole(b.id, user.id, null);
        expect(await storage.listMemberships({ userId: user.id })).toEqual([inA]);
      });

      it('ends sessions', async () => {
        const userId = crypto.randomUUID();
        const newSession = (createdAt: number) => ({
          tokenHash: hexId(),
          userId,
          createdAt,
          expiresAt: createdAt + 10,
        });
        const [old, one, two] = [newSession(T0), newSession(T0 + 10), newSession(T0 + 11)];
        for (const session of [old, one, two]) await storage.createSession(session);
        expect(await storage.findSession(old.tokenHash)).toBeNull();
        expect(await storage.findSession(one.tokenHash)).toEqual(one);
        await storage.deleteSession(one.tokenHash);
        expect(await storage.findSession(one.tokenHash)).toBeNull();
        await storage.deleteSessions(userId);
        expect(await storage.findSession(two.tokenHash)).toBeNull();
      });

      it('renames a project and keeps an audit log for each', async () => {
        const [a, b] = [await newProject('A'), await newProject('B')];
        await storage.renameProject(a.id, 'Renamed');
        expect((await storage.listProjects([a.id]))[0]?.name).toBe('Renamed');
        const entry = (projectId: string | null, detail: string) => ({
          at: T0,
          actor: 'Sam',
          action: 'key.create',
          projectId,
          detail,
        });
        await storage.addAudit(entry(a.id, 'one'));
        await storage.addAudit(entry(b.id, 'elsewhere'));
        await storage.addAudit(entry(null, 'everywhere'));
        await storage.addAudit(entry(a.id, 'two'));
        const log = await storage.listAudit(a.id, 10);
        expect(log).toEqual([entry(a.id, 'two'), entry(a.id, 'one')]);
        expect(await storage.listAudit(a.id, 1)).toHaveLength(1);
      });
    });

    it('returns null for an unknown issue', async () => {
      expect(await storage.getIssue('missing')).toBeNull();
    });
  });
}
