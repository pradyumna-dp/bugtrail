import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/app';

/** Answers by path, such as "GET projects". A function sees the body. */
type Answers = Record<string, unknown | ((body: unknown) => unknown)>;

const project = {
  id: 'p1',
  name: 'Shop',
  role: 'admin',
  activeIssues: 1,
  eventsToday: 3,
  repeatedToday: 1,
  droppedToday: 0,
  maxEventsPerDay: 5000,
};
const issue = {
  id: 'i1',
  projectId: 'p1',
  type: 'TypeError',
  message: '<img src=x onerror=alert(1)>',
  culprit: 'submit (cart.js)',
  status: 'open',
  platform: 'web',
  firstRelease: null,
  lastRelease: null,
  firstSeen: '2026-01-01T00:00:00Z',
  lastSeen: '2026-01-01T00:00:00Z',
  eventCount: 1284903,
  userCount: 2041,
  trend: Array(14).fill(1),
};
const status = (id: string, label: string) => ({
  id,
  label,
  isBuiltIn: true,
  style: id,
  canBeSet: id !== 'regressed',
});
const DEFAULTS: Answers = {
  'GET auth/me': { id: 'u1', email: 'sam@example.com', name: 'Sam', isOwner: true },
  'GET projects': { items: [project] },
  'GET projects/p1/statuses': {
    items: [
      status('open', 'Open'),
      status('resolved', 'Resolved'),
      status('regressed', 'Regressed'),
    ],
  },
  'GET projects/p1/facets': { releases: ['1.0.0'], environments: [], statusCounts: { open: 1 } },
  'GET projects/p1/stats': {
    from: '2026-01-01T00:00:00Z',
    bucketHours: 6,
    buckets: 28,
    series: [{ platform: 'web', data: Array(28).fill(1) }],
  },
  'GET projects/p1/issues': { items: [issue], nextCursor: null },
};

let root: Root;
let container: HTMLElement;
let requests: { method: string; url: URL; body: unknown }[];

async function open(hash: string, answers: Answers = {}) {
  const all = { ...DEFAULTS, ...answers };
  requests = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, url, body });
    const answer = all[`${method} ${url.pathname.replace('/api/v1/', '')}`];
    if (answer === undefined)
      return Response.json({ error: { code: 'x', message: 'No' } }, { status: 404 });
    const value = typeof answer === 'function' ? answer(body) : answer;
    return value instanceof Response ? value : Response.json(value);
  });
  window.location.hash = hash;
  await act(async () => root.render(<App />));
  await settle();
}
/** Lets answers arrive and React show them. */
const settle = (ms = 20) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const button = (text: string) => {
  const found = [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === text,
  );
  if (!found) throw new Error(`No button "${text}" in: ${container.textContent}`);
  return found;
};
const click = async (element: HTMLElement) => {
  await act(async () => element.click());
  await settle();
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('shows the login page to someone who is not logged in', async () => {
  const denied = () =>
    Response.json({ error: { code: 'not_logged_in', message: '' } }, { status: 401 });
  await open('', { 'GET auth/me': denied });
  expect(container.querySelector('h1')?.textContent).toBe('Log in');
});

it('shows the password only when asked to', async () => {
  const denied = () =>
    Response.json({ error: { code: 'not_logged_in', message: '' } }, { status: 401 });
  await open('', { 'GET auth/me': denied });
  const box = container.querySelector('[autocomplete="current-password"]') as HTMLInputElement;
  const toggle = () => container.querySelector('.bt-password button') as HTMLButtonElement;
  expect(box.type).toBe('password');
  await click(toggle());
  expect([box.type, toggle().getAttribute('aria-label')]).toEqual(['text', 'Hide password']);
  await click(toggle());
  expect(box.type).toBe('password');
});

it('returns to the login page when the session ends', async () => {
  const denied = () =>
    Response.json({ error: { code: 'not_logged_in', message: '' } }, { status: 401 });
  await open('#/health', { 'GET health': denied });
  expect(container.querySelector('h1')?.textContent).toBe('Log in');
});

it('opens on the issues of the first project, showing only active ones', async () => {
  await open('');
  expect(window.location.hash).toBe('#/p/p1/issues');
  expect(container.textContent).toContain('1,284,903');
  const list = requests.filter(({ url }) => url.pathname.endsWith('/issues')).at(-1);
  expect(list?.url.searchParams.getAll('status')).toEqual(['open', 'regressed']);
});

it('shows text from events as text', async () => {
  await open('#/p/p1/issues');
  expect(container.querySelector('img')).toBeNull();
  expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
});

it('changes a status and offers to undo it', async () => {
  const change = vi.fn(() => ({ changed: [{ issueId: 'i1', changeId: 'c1' }] }));
  const undo = vi.fn(() => ({ status: 'open' }));
  await open('#/p/p1/issues', {
    'POST projects/p1/issues/status': change,
    'DELETE issues/i1/history/c1': undo,
  });
  await click(container.querySelector('.bt-irow .bt-chipbtn') as HTMLElement);
  expect(container.querySelector('[role=menu]')?.textContent).toBe('OpenResolved');
  await click(button('Resolved'));
  expect(change).toHaveBeenCalledWith({ issueIds: ['i1'], status: 'resolved' });
  expect(container.textContent).toContain('Issue set to Resolved');
  await click(button('Undo'));
  expect(undo).toHaveBeenCalledOnce();
});

it('gives a viewer nothing to change', async () => {
  await open('#/p/p1/issues', { 'GET projects': { items: [{ ...project, role: 'viewer' }] } });
  expect(container.querySelector('.bt-irow')).not.toBeNull();
  expect(container.querySelector('.bt-irow button')).toBeNull();
  expect(container.querySelector('.bt-irow input')).toBeNull();
});

it('keeps filters in the address and sends them', async () => {
  await open('#/p/p1/issues?view=all&release=1.0.0&sort=eventCount&text=total');
  const list = requests.filter(({ url }) => url.pathname.endsWith('/issues')).at(-1);
  expect(list?.url.search).toBe('?sort=eventCount&text=total&release=1.0.0');
  await click(button('Clear all'));
  expect(window.location.hash).toBe('#/p/p1/issues?view=all&sort=eventCount');
});

it('says when the database cannot be reached', async () => {
  const broken = () =>
    Response.json({ error: { code: 'internal_error', message: 'No' } }, { status: 500 });
  await open('#/p/p1/issues', { 'GET projects/p1/issues': broken });
  expect(container.textContent).toContain('Couldn’t load issues');
});

const press = async (target: EventTarget, key: string, options: KeyboardEventInit = {}) => {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
  });
  await settle();
};

it('goes to a page from the keyboard', async () => {
  await open('#/p/p1/issues');
  await press(document, 'k', { ctrlKey: true });
  const search = container.querySelector('[role=combobox]') as HTMLInputElement;
  const chosen = () => container.querySelector('[role=option][aria-selected=true]')?.textContent;
  expect(chosen()).toContain('Issues');
  await press(search, 'ArrowDown');
  expect(chosen()).toContain('Settings');
  await press(search, 'Enter');
  expect(window.location.hash).toBe('#/p/p1/settings');
  expect(container.querySelector('[role=combobox]')).toBeNull();
});

it('finds issues by their text from any page', async () => {
  await open('#/p/p1/settings');
  await press(document, 'k', { ctrlKey: true });
  const search = container.querySelector('[role=combobox]') as HTMLInputElement;
  await act(async () => {
    // React only notices a value set the way the browser sets it.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search, 'img');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle(260);
  const asked = requests.filter(({ url }) => url.pathname.endsWith('/issues')).at(-1);
  expect(asked?.url.search).toBe('?text=img&limit=6');
  await press(search, 'Enter');
  expect(window.location.hash).toBe('#/p/p1/issues/i1');
});

it('switches between projects', async () => {
  await open('#/p/p1/issues', {
    'GET projects': { items: [project, { ...project, id: 'p2', name: 'Blog' }] },
  });
  await click(container.querySelector('.app-nav .app-switch') as HTMLElement);
  await click(
    [...container.querySelectorAll<HTMLElement>('[role=menuitemradio]')].find((item) =>
      item.textContent?.includes('Blog'),
    ) as HTMLElement,
  );
  expect(window.location.hash).toBe('#/p/p2/issues');
});

it('starts each page at its top, also where scrollTo returns a promise', async () => {
  const scrollTo = vi.fn(async () => {});
  vi.stubGlobal('scrollTo', scrollTo);
  await open('#/p/p1/issues');
  scrollTo.mockClear();
  await act(async () => {
    window.location.hash = '#/projects';
  });
  await settle();
  expect(container.querySelector('h1')?.textContent).toBe('Projects');
  expect(scrollTo).toHaveBeenCalledWith(0, 0);
});

const key = {
  id: 'k1',
  type: 'ingest',
  name: 'web',
  publicKey: 'bt_ingest_abc',
  allowedOrigins: null,
  allowedApps: null,
  permissions: null,
  projectIds: ['p1'],
  createdAt: 0,
  expiresAt: null,
  revokedAt: null,
};
const nothingYet: Answers = {
  'GET projects/p1/facets': { releases: [], environments: [], statusCounts: {} },
  'GET projects/p1/issues': { items: [], nextCursor: null },
};

it('offers to connect an app only until there is a key', async () => {
  await open('#/p/p1/issues', { ...nothingYet, 'GET projects/p1/keys': { items: [] } });
  expect(container.textContent).toContain('Connect an app');
  await act(async () => root.unmount());
  root = createRoot(container);
  await open('#/p/p1/issues', { ...nothingYet, 'GET projects/p1/keys': { items: [key] } });
  expect(container.textContent).toContain('Waiting for the first error from Shop');
  expect(container.textContent).not.toContain('Connect an app');
});

it('shows the setup code again for a key made earlier', async () => {
  const revoked = { ...key, id: 'k2', publicKey: 'bt_ingest_old', revokedAt: 1 };
  await open('#/p/p1/setup', { ...nothingYet, 'GET projects/p1/keys': { items: [key, revoked] } });
  expect(container.textContent).toContain("key: 'bt_ingest_abc'");
  expect(container.textContent).not.toContain('bt_ingest_old');
});

it('asks before a project keeps IP addresses', async () => {
  const saved: unknown[] = [];
  await open('#/p/p1/settings/privacy', {
    'GET projects/p1/privacy': { storeUserId: true, storeIp: false },
    'PUT projects/p1/privacy': (body: unknown) => {
      saved.push(body);
      return body;
    },
  });
  expect(container.textContent).toContain('This is not legal advice');
  await act(async () =>
    container.querySelector<HTMLInputElement>('input[aria-label="Keep IP addresses"]')?.click(),
  );
  await click(button('Save'));
  expect(saved).toEqual([]);
  expect(container.textContent).toContain('Following the privacy laws');
  await click(button('Keep them'));
  expect(saved).toEqual([{ storeUserId: true, storeIp: true }]);
});

it('points out keys that stop working soon or already did', async () => {
  const day = 86_400_000;
  const ending = (id: string, days: number) => ({
    ...key,
    id,
    name: id,
    // Half a day more, so that the text does not depend on the time the test takes.
    expiresAt: Date.now() + (days + 0.5) * day,
  });
  const items = [ending('far', 40), ending('soon', 5), ending('gone', -4)];
  await open('#/p/p1/settings/keys', { 'GET projects/p1/keys': { items } });
  const bold = [...container.querySelectorAll('li b')].map((b) => b.textContent);
  expect(container.textContent).toContain('stops working in 40 days');
  expect(bold).toContain(' · stops working in 5 days');
  expect(bold).toContain(' · expired 3 d ago');

  await open('#/p/p1/setup', { ...nothingYet, 'GET projects/p1/keys': { items: [items[2]] } });
  expect(container.textContent).toContain('Create a key');
});

it('adds an email alert, and says what is stored and what is sent', async () => {
  const alerts = { items: [], canStore: true, canEmail: true, maxPerHour: 10 };
  const channel = { id: 'c1', kind: 'email', name: 'me', hint: 'a@b.co through smtp.b.co' };
  await open('#/p/p1/settings/alerts', {
    'GET projects/p1/alerts': alerts,
    'POST projects/p1/alerts': { ...channel, signingSecret: null },
  });
  expect(container.textContent).toContain('stored encrypted in your database');
  expect(container.textContent).toContain('It never holds user IDs, IP addresses');
  const set = async (element: Element | null, value: string) => {
    const type = element instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(type.prototype, 'value')?.set?.call(element, value);
      element?.dispatchEvent(new Event('input', { bubbles: true }));
      element?.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  await set(container.querySelector('form select'), 'email');
  expect(container.textContent).toContain('create an app password');
  const boxes = [...container.querySelectorAll('form input:not([type=checkbox])')];
  const values = ['me', 'smtp.b.co', '587', 'x@b.co', 'pw'];
  for (const [i, value] of values.entries()) await set(boxes[i] ?? null, value);
  expect((boxes[4] as HTMLInputElement).type).toBe('password');
  // The sender follows the login.
  expect((boxes[5] as HTMLInputElement).value).toBe('x@b.co');
  const address = (n: number) => container.querySelector(`[aria-label="Email address ${n}"]`);
  await set(address(1), 'a@b.co');
  for (let i = 0; i < 4; i++) await click(button('Add another address'));
  expect(container.textContent).toContain('That is the most for one channel');
  await set(address(2), 'c@b.co');
  for (const n of [5, 4, 3]) {
    await click(container.querySelector(`[aria-label="Remove address ${n}"]`) as HTMLElement);
  }
  await click(button('Add channel'));
  expect(requests.find(({ method }) => method === 'POST')?.body).toEqual({
    kind: 'email',
    name: 'me',
    includeMessage: true,
    target: {
      host: 'smtp.b.co',
      port: 587,
      username: 'x@b.co',
      password: 'pw',
      from: 'x@b.co',
      to: ['a@b.co', 'c@b.co'],
    },
  });
});

it('explains how to get an encryption key when there is none', async () => {
  const alerts = { items: [], canStore: false, canEmail: true, maxPerHour: 10 };
  await open('#/p/p1/settings/alerts', { 'GET projects/p1/alerts': alerts });
  expect(container.textContent).toContain('npx bugtrail secret --remote');
  expect(container.textContent).not.toContain('Send to');
});

it('says so when an older version did not keep the key', async () => {
  await open('#/p/p1/setup', {
    ...nothingYet,
    'GET projects/p1/keys': { items: [{ ...key, publicKey: null }] },
  });
  expect(container.textContent).toContain('cannot be shown again');
  expect(container.textContent).toContain("key: 'YOUR_INGEST_KEY'");
});

it('has setup code for each platform, and warns when a key cannot work there', async () => {
  await open('#/p/p1/setup', {
    ...nothingYet,
    'GET projects/p1/keys': { items: [{ ...key, allowedOrigins: ['https://a.co'] }] },
  });
  expect(container.textContent).toContain('npm install bugtrail-sdk-web');
  expect(container.textContent).toContain('only works on pages at https://a.co');
  // The prompt for an agent says it too, so that it asks for a second key for a server.
  expect(container.textContent).toContain('only works in a browser, on https://a.co');
  expect(container.textContent).toContain('(optional)');
  expect(container.textContent).toContain(
    'sourcemaps upload ../your-app/dist --release 1.0.0 --project p1',
  );
  await click(container.querySelector('input[aria-label=Android]') as HTMLElement);
  expect(container.textContent).toContain('bugtrail-android');
  expect(container.textContent).toContain('bt_ingest_abc');
  expect(container.textContent).toContain('does not work for Android');
  expect(container.textContent).not.toContain('sourcemaps upload');
});

it('offers a key for one Android app only to that app', async () => {
  const android = { ...key, id: 'k2', name: 'android', publicKey: 'bt_ingest_droid' };
  const limited = { ...android, allowedApps: ['com.example.shop'] };
  const setup = (items: object[]) =>
    open('#/p/p1/setup', { ...nothingYet, 'GET projects/p1/keys': { items } });
  await setup([key, limited]);
  expect(container.textContent).toContain('bt_ingest_abc');
  expect(container.textContent).not.toContain('bt_ingest_droid');
  expect(container.textContent).toContain('android: com.example.shop');
  await click(container.querySelector('input[aria-label=Android]') as HTMLElement);
  expect(container.textContent).toContain('Public ingest key: bt_ingest_abc');
  expect(container.textContent).toContain('only works in the app com.example.shop');

  await act(async () => root.unmount());
  root = createRoot(container);
  await setup([limited]);
  expect(container.textContent).toContain('only works in the Android app com.example.shop');
  await click(container.querySelector('input[aria-label=React]') as HTMLElement);
  expect(container.textContent).toContain('This key does not work for React');
});

it.each([
  [100_000_000, null],
  [400_000_000, 'The database is 80% full'],
  [500_000_000, 'The database is 100% full'],
])('warns about a database of %i bytes only from 80%%', async (bytes, warning) => {
  const health = {
    usesQueue: false,
    lastMaintenance: null,
    failures: [],
    maxEventsPerDay: 5000,
    database: { bytes, maxBytes: 500_000_000, whenFull: 'delete-oldest' },
    projects: [],
  };
  await open('#/health', { 'GET health': health });
  expect(container.textContent).toContain('of 500 MB');
  if (warning) expect(container.textContent).toContain(warning);
  else expect(container.textContent).not.toContain('% full');
});

it('asks for no database when there is only one', async () => {
  await open('#/projects');
  await click(button('New project'));
  expect(container.querySelector('select')).toBeNull();
});

it('lets an owner choose the database of a new project, when there are several', async () => {
  const shop = { ...project, database: 'shop', isUnavailable: true };
  await open('#/projects', {
    'GET projects': { items: [shop], databases: ['shop', 'blog'] },
  });
  expect(container.textContent).toContain('Its database “shop” does not answer');
  expect(container.textContent).not.toContain('active issue');
  await click(button('New project'));
  const select = container.querySelector('select') as HTMLSelectElement;
  expect([...select.options].map(({ text }) => text)).toEqual(['Main database', 'shop', 'blog']);
});

it('shows each database on the health page, and which one is away', async () => {
  const space = { maxBytes: 1_000_000_000, whenFull: 'refuse' };
  const used = { maxEventsPerDay: 5000, stored: 0, repeated: 0, dropped: 0, sampled: 0 };
  const rest = { ...used, failingAlerts: 0, lost: [] };
  await open('#/health', {
    'GET health': {
      usesQueue: false,
      lastMaintenance: null,
      failures: [],
      database: { ...space, bytes: 1000 },
      databases: [
        { ...space, name: 'shop', works: false, bytes: null },
        { ...space, name: 'blog', works: true, bytes: 950_000_000 },
      ],
      projects: [
        { id: 'p1', name: 'Shop', database: 'shop', ...rest },
        { id: 'p2', name: 'Blog', database: 'blog', ...rest },
      ],
    },
  });
  const text = container.textContent ?? '';
  expect(text).toContain('Something needs a look');
  expect(text).toContain('The database “shop” does not answer');
  expect(text).toContain('New errors of Shop are not stored there now');
  expect(text).toContain('The database “blog” is full, so new events are refused');
  expect(text).toContain('950 MB of 1 GB');
  expect(text).toContain('Main database');
});

it('says which apps gave up on errors', async () => {
  const today = {
    maxEventsPerDay: 5000,
    stored: 0,
    repeated: 0,
    dropped: 0,
    sampled: 0,
    failingAlerts: 0,
  };
  await open('#/health', {
    'GET health': {
      usesQueue: false,
      lastMaintenance: null,
      failures: [],
      database: { bytes: 1000, maxBytes: 500_000_000, whenFull: 'delete-oldest' },
      projects: [
        { id: 'p1', name: 'Shop', ...today, lost: [{ platform: 'web', count: 1200 }] },
        { id: 'p2', name: 'Quiet', ...today, lost: [] },
      ],
    },
  });
  expect(container.textContent).toContain('Something needs a look');
  expect(container.textContent).toContain('Shop: 1,200 from Web. The apps gave up');
  expect(container.textContent).not.toContain('Quiet:');
});

it('saves the limits of a project and deletes it after its name', async () => {
  const limits = {
    limits: { maxEventsPerDay: null, eventDays: 7, samplePercent: null },
    defaults: { maxEventsPerDay: 5000, eventDays: 30, samplePercent: 100 },
  };
  let rounds = 0;
  await open('#/p/p1/settings/general', {
    'GET projects/p1/limits': limits,
    'PUT projects/p1/limits': limits,
    // Two requests are needed for this one.
    'DELETE projects/p1': () => Response.json({ done: ++rounds === 2 }),
  });
  await click(button('Save limits'));
  expect(requests.find((r) => r.method === 'PUT')?.body).toEqual(limits.limits);

  await click(button('Delete project'));
  // Nothing happens until the name of the project is typed.
  expect(button('Delete for good').disabled).toBe(true);
  const name = container.querySelector(
    '[aria-label="Name of the project to delete"]',
  ) as HTMLInputElement;
  const heading = container.querySelector('dialog h2')?.textContent ?? '';
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(name, heading.replace(/^Delete “|”\?$/g, ''));
    name.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(button('Delete for good'));
  expect(requests.filter((r) => r.method === 'DELETE')).toHaveLength(2);
  expect(window.location.hash).toBe('#/projects');
});

it('shows what matches before deleting anyone’s events', async () => {
  let rounds = 0;
  await open('#/p/p1/settings/data', {
    'POST projects/p1/data/search': { events: 3, issues: 1 },
    'POST projects/p1/data/delete': () =>
      Response.json({ events: 2, issues: 0, done: ++rounds === 2 }),
  });
  const value = container.querySelector('input[maxlength="200"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(value, 'u-7');
    value.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(button('Find events'));
  expect(container.textContent).toContain('3 events in 1 issue match');
  expect(requests.at(-1)?.body).toEqual({ userId: 'u-7' });

  await click(button('Delete them'));
  await click(button('Delete for good'));
  expect(container.textContent).toContain('4 events deleted');
});

it.each([
  [100_000_000, null, 'Choose what happens when the database is full'],
  [480_000_000, 'refuse', 'so new events are refused'],
  [480_000_000, 'delete-oldest', 'deletes the oldest events'],
  [480_000_000, null, 'Set limits.whenFull'],
] as const)('says what a database of %i bytes does with %s', async (bytes, whenFull, text) => {
  const health = {
    usesQueue: false,
    lastMaintenance: null,
    failures: [],
    maxEventsPerDay: 5000,
    database: { bytes, maxBytes: 500_000_000, whenFull },
    projects: [],
  };
  await open('#/health', { 'GET health': health });
  expect(container.textContent).toContain(text);
});
