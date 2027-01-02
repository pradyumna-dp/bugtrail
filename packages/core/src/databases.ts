import { type Issue, type Project, SchemaOutdatedError, type StorageAdapter } from './storage.js';

/** A database that some projects keep their errors in, beside the main one. */
export interface ExtraDatabase {
  name: string;
  storage: StorageAdapter;
}

/** The project's database cannot be used right now. Others are not affected. */
export class DatabaseUnavailableError extends Error {
  override name = 'DatabaseUnavailableError';
}

export interface RoutedStorage extends StorageAdapter {
  /** The name of the database that a project keeps its errors in. Null for the main one. */
  databaseOf(projectId: string): Promise<string | null>;
  /** Whether a database gave no answer to the last question that went to all of them. */
  isSilent(name: string | undefined): boolean;
}

/** How long a list over all databases waits for one that does not answer. */
const PATIENCE_MS = 5_000;
/** Enough for what a busy dashboard shows. */
const MAX_REMEMBERED = 5_000;

/**
 * Makes one storage of several databases. The main one holds projects, keys, people, settings and
 * alerts, and the errors of every project that names no other. Each other database holds the errors
 * of the projects that were created in it.
 */
export function routeStorage(
  main: StorageAdapter,
  extra: readonly ExtraDatabase[],
  onError: (error: unknown) => void,
): RoutedStorage {
  const others = new Map(extra.map(({ name, storage }) => [name, guard(name, storage)]));
  /** A project stays in the database it was created in, so this never changes. */
  const projects = new Map<string, string | null>();
  const issues = new Map<string, string | null>();
  const silent = new Set<string>();

  async function databaseOf(projectId: string): Promise<string | null> {
    const known = projects.get(projectId);
    if (known !== undefined) return known;
    const [project] = await main.listProjects([projectId]);
    if (!project) return null;
    const name = project.database ?? null;
    remember(projects, projectId, name);
    return name;
  }

  function storageOf(name: string | null): StorageAdapter {
    if (name === null) return main;
    const storage = others.get(name);
    if (storage) return storage;
    throw new DatabaseUnavailableError(
      `This project keeps its errors in the database "${name}", which is missing from the settings of Bugtrail. Add it again under "databases"; nothing was deleted.`,
    );
  }

  const forProject = async (projectId: string) => storageOf(await databaseOf(projectId));

  /** An answer from every database. One that fails is left out, except for the main one. */
  async function everywhere<T>(ask: (storage: StorageAdapter) => Promise<T>): Promise<T[]> {
    const [first, ...rest] = await Promise.all([
      ask(main),
      ...[...others].map(([name, storage]) =>
        patiently(name, ask(storage)).then(
          (answer) => {
            silent.delete(name);
            return answer;
          },
          (error) => {
            silent.add(name);
            onError(error);
            return undefined;
          },
        ),
      ),
    ]);
    return [first as T, ...rest.filter((answer) => answer !== undefined)];
  }

  async function findIssue(id: string): Promise<Issue | null> {
    const known = issues.get(id);
    if (known !== undefined) return storageOf(known).getIssue(id);
    const own = async (name: string | null, storage: StorageAdapter) => {
      const issue = await storage.getIssue(id);
      // A database can be shared, so it does not decide itself which projects are in it.
      if (!issue || (await databaseOf(issue.projectId)) !== name) return null;
      remember(issues, id, name);
      return issue;
    };
    const inMain = await own(null, main);
    if (inMain || others.size === 0) return inMain;
    const answers = await Promise.allSettled(
      [...others].map(([name, storage]) => patiently(name, own(name, storage))),
    );
    const found = answers.find((answer) => answer.status === 'fulfilled' && answer.value !== null);
    if (found?.status === 'fulfilled') return found.value;
    // It may be in the one that failed, so "there is no such issue" would be wrong.
    const failed = answers.find((answer) => answer.status === 'rejected');
    if (failed) throw failed.reason;
    return null;
  }
  const forIssue = async (id: string) => {
    if (!issues.has(id)) await findIssue(id);
    return storageOf(issues.get(id) ?? null);
  };

  const own: Partial<RoutedStorage> = {
    databaseOf,
    isSilent: (name) => name !== undefined && (silent.has(name) || !others.has(name)),

    async createProject(project: Project) {
      const { database } = project;
      if (!database) return main.createProject(project);
      const storage = storageOf(database);
      // There first: a project that the main database does not know cannot be seen or used.
      await storage.createProject(project);
      await main.createProject(project);
    },
    async setProjectLimits(projectId, limits) {
      const storage = await forProject(projectId);
      if (storage !== main) await storage.setProjectLimits(projectId, limits);
      await main.setProjectLimits(projectId, limits);
    },
    async deleteProject(projectId, limit) {
      const storage = await forProject(projectId);
      if (storage !== main) {
        // The keys, so that nothing new arrives, then the errors. Until the main database forgets
        // the project, this can be repeated.
        await main.removeProjectKeys(projectId);
        if (!(await storage.deleteProject(projectId, limit))) return false;
      }
      return main.deleteProject(projectId, limit);
    },

    recordEvent: async (input) => (await forProject(input.event.projectId)).recordEvent(input),
    addDropped: async (id, ...rest) => (await forProject(id)).addDropped(id, ...rest),
    addSampled: async (id, ...rest) => (await forProject(id)).addSampled(id, ...rest),
    addLost: async (id, ...rest) => (await forProject(id)).addLost(id, ...rest),
    getUsage: async (id, day) => (await forProject(id)).getUsage(id, day),
    countEvents: async (id, filter) => (await forProject(id)).countEvents(id, filter),
    deleteEvents: async (id, ...rest) => (await forProject(id)).deleteEvents(id, ...rest),
    forgetPerson: async (id, person) => (await forProject(id)).forgetPerson(id, person),
    changeStatuses: async (id, changes) => (await forProject(id)).changeStatuses(id, changes),
    getProjectTrend: async (id, ...rest) => (await forProject(id)).getProjectTrend(id, ...rest),
    listFacets: async (id) => (await forProject(id)).listFacets(id),
    listStatuses: async (id) => (await forProject(id)).listStatuses(id),
    saveStatus: async (status) => (await forProject(status.projectId)).saveStatus(status),
    deleteStatus: async (projectId, id) =>
      (await forProject(projectId)).deleteStatus(projectId, id),
    saveSourceMap: async (map) => (await forProject(map.projectId)).saveSourceMap(map),
    findSourceMapParts: async (query) =>
      (await forProject(query.projectId)).findSourceMapParts(query),
    listSourceMaps: async (id) => (await forProject(id)).listSourceMaps(id),
    deleteSourceMaps: async (id, release) => (await forProject(id)).deleteSourceMaps(id, release),
    async listIssues(projectId, query) {
      const name = await databaseOf(projectId);
      const page = await storageOf(name).listIssues(projectId, query);
      for (const { id } of page.items) remember(issues, id, name);
      return page;
    },

    getIssue: findIssue,
    listEvents: async (id, page) => (await forIssue(id)).listEvents(id, page),
    listIssueFacets: async (id) => (await forIssue(id)).listIssueFacets(id),
    listStatusChanges: async (id) => (await forIssue(id)).listStatusChanges(id),
    undoStatusChange: async (id, ...rest) => (await forIssue(id)).undoStatusChange(id, ...rest),
    async getIssueTrends(issueIds, ...rest) {
      const groups = await groupBy(issueIds, forIssue);
      const answers = [...groups].map(([storage, ids]) => storage.getIssueTrends(ids, ...rest));
      return (await Promise.all(answers)).flat();
    },
    async getEvent(id, projectIds) {
      if (projectIds === 'all') {
        const found = await everywhere((storage) => storage.getEvent(id, 'all'));
        return found.find((event) => event !== null) ?? null;
      }
      const groups = await groupBy(projectIds, databaseOf);
      const answers = await Promise.all(
        [...groups].map(([name, ids]) => storageOf(name).getEvent(id, ids)),
      );
      return answers.find((event) => event !== null) ?? null;
    },

    async countByStatus(projectIds) {
      return (await everywhere((storage) => storage.countByStatus(projectIds))).flat();
    },
    async listUsage(day) {
      return (await everywhere((storage) => storage.listUsage(day))).flat();
    },
    async listLost(fromDay) {
      return (await everywhere((storage) => storage.listLost(fromDay))).flat();
    },
    async deleteOldCounts(beforeHour) {
      await everywhere((storage) => storage.deleteOldCounts(beforeHour));
    },
    async deleteExpired(request) {
      const answers = await everywhere((storage) => storage.deleteExpired(request));
      return answers.reduce((a, b) => ({
        events: a.events + b.events,
        issues: a.issues + b.issues,
      }));
    },
  };
  // What is not about the errors of a project is for the main database.
  return through(
    main,
    (method, call) => own[method as keyof RoutedStorage] ?? call,
  ) as RoutedStorage;
}

async function groupBy<K, V>(items: readonly K[], keyOf: (item: K) => Promise<V>) {
  const groups = new Map<V, K[]>();
  for (const item of items) {
    const key = await keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

function remember<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.size >= MAX_REMEMBERED) map.delete(map.keys().next().value as string);
  map.set(key, value);
}

const unavailable = (name: string, problem: string, cause?: unknown) =>
  new DatabaseUnavailableError(`The database "${name}" ${problem}`, { cause });

/** Does not let one database hold up what the others have to say. */
export function patiently<T>(name: string, work: Promise<T>, ms = PATIENCE_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(unavailable(name, `did not answer in ${ms / 1000} seconds`)),
      ms,
    );
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** Checks the schema before the first use, and says which database it is that fails. */
function guard(name: string, storage: StorageAdapter): StorageAdapter {
  let ready = false;
  const call = async (method: string, args: unknown[]) => {
    try {
      if (!ready) {
        await storage.checkSchema();
        // Only success is remembered, so a database migrated later starts working by itself.
        ready = true;
      }
      const work = storage[method as keyof StorageAdapter] as (...args: unknown[]) => unknown;
      return await work.apply(storage, args);
    } catch (error) {
      if (error instanceof SchemaOutdatedError) {
        throw new SchemaOutdatedError(`In the database "${name}": ${error.message}`);
      }
      throw unavailable(name, 'had a problem; see the server log', error);
    }
  };
  return through(storage, (method, _, isMethod) =>
    isMethod ? (...args: unknown[]) => call(method, args) : undefined,
  );
}

/**
 * The same storage with other methods in front. An adapter can be an instance of a class, so this does
 * not copy its methods, and calls them on the adapter itself.
 */
function through(
  storage: StorageAdapter,
  choose: (method: string, original: unknown, isMethod: boolean) => unknown,
): StorageAdapter {
  return new Proxy(storage, {
    get(target, method) {
      const original: unknown = Reflect.get(target, method);
      const isMethod = typeof original === 'function';
      const call = isMethod ? (...args: unknown[]) => original.apply(target, args) : original;
      return typeof method === 'string' ? choose(method, call, isMethod) : call;
    },
  });
}
