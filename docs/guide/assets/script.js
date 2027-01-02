/** The small moving parts of the documentation site. Every page also reads well without them. */
const root = document.documentElement.dataset.root ?? './';
const one = (selector, from = document) => from.querySelector(selector);
const all = (selector, from = document) => [...from.querySelectorAll(selector)];

// Light and dark
one('[data-theme-switch]').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('theme', theme);
  } catch {
    // Without storage, the choice lasts for this page.
  }
});

// The menu on small screens
const menuButton = one('[data-menu]');
menuButton.addEventListener('click', () => {
  const isOpen = document.body.classList.toggle('menu-open');
  menuButton.setAttribute('aria-expanded', String(isOpen));
});
one('.menu [aria-current]')?.scrollIntoView({ block: 'nearest' });

// Copying
async function copy(button, text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return;
  }
  button.classList.add('copied');
  setTimeout(() => button.classList.remove('copied'), 1600);
}
for (const button of all('[data-copy]')) {
  button.addEventListener('click', () =>
    copy(button, one('code', button.parentElement).textContent),
  );
}
for (const button of all('[data-copy-text]')) {
  button.addEventListener('click', () => copy(button, button.dataset.copyText));
}
for (const button of all('[data-copy-prompt]')) {
  button.addEventListener('click', () => copy(button, one('#prompt').textContent));
}

// Tabs
document.documentElement.classList.add('ready');
for (const tabs of all('[data-tabs]')) {
  const buttons = all('[role=tab]', tabs);
  const show = (chosen) => {
    for (const button of buttons) {
      const isChosen = button === chosen;
      button.setAttribute('aria-selected', String(isChosen));
      button.tabIndex = isChosen ? 0 : -1;
      one(`#${button.getAttribute('aria-controls')}`).hidden = !isChosen;
    }
  };
  show(buttons[0]);
  for (const [i, button] of buttons.entries()) {
    button.addEventListener('click', () => show(button));
    button.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = buttons[(i + step + buttons.length) % buttons.length];
      show(next);
      next.focus();
    });
  }
}

// The heading that is being read, in the list on the right
const tocLinks = new Map(all('.toc a').map((link) => [link.getAttribute('href').slice(1), link]));
if (tocLinks.size > 0) {
  const headings = [...tocLinks.keys()].map((id) => document.getElementById(id));
  const mark = () => {
    const passed = headings.filter((heading) => heading.getBoundingClientRect().top < 120);
    const current = passed.at(-1) ?? headings[0];
    for (const [id, link] of tocLinks) link.classList.toggle('current', id === current.id);
  };
  addEventListener('scroll', mark, { passive: true });
  mark();
}

// Search
const dialog = one('dialog.search');
const box = one('input', dialog);
const results = one('.results', dialog);
let index;
let chosen = 0;

async function openSearch() {
  if (dialog.open) return;
  dialog.showModal();
  box.select();
  index ??= fetch(`${root}guide/assets/search.json`).then((response) => response.json());
  await search();
}

/** Every word has to be somewhere in the section; a match in a title counts for more. */
function score(entry, words) {
  let total = 0;
  for (const word of words) {
    if (entry.title.toLowerCase().includes(word)) total += 10;
    else if (entry.page.toLowerCase().includes(word)) total += 5;
    else if (entry.text.toLowerCase().includes(word)) total += 1;
    else return 0;
  }
  return total;
}

function excerpt(text, words) {
  const at = Math.max(
    0,
    text.toLowerCase().indexOf(words.find((w) => text.toLowerCase().includes(w)) ?? ''),
  );
  const start = at > 50 ? text.indexOf(' ', at - 40) + 1 : 0;
  return (start > 0 ? '… ' : '') + text.slice(start, start + 130);
}

async function search() {
  const words = box.value.toLowerCase().split(/\s+/).filter(Boolean);
  let entries;
  try {
    entries = await index;
  } catch {
    results.textContent = 'The search could not be loaded.';
    return;
  }
  const found = words.length
    ? entries
        .map((entry) => ({ entry, points: score(entry, words) }))
        .filter(({ points }) => points > 0)
        .sort((a, b) => b.points - a.points)
        .slice(0, 12)
        .map(({ entry }) => entry)
    : entries.filter(({ url }) => !url.includes('#')).slice(0, 8);
  chosen = 0;
  results.replaceChildren(
    ...found.map((entry) => {
      const link = document.createElement('a');
      link.href = `${root}guide/${entry.url}`;
      const title = document.createElement('b');
      title.textContent =
        entry.title === entry.page ? entry.page : `${entry.page} › ${entry.title}`;
      const text = document.createElement('span');
      text.textContent = excerpt(entry.text, words);
      link.append(title, text);
      return link;
    }),
  );
  if (found.length === 0) results.textContent = `Nothing found for “${box.value}”.`;
  choose(0);
}

function choose(position) {
  const links = all('a', results);
  if (links.length === 0) return;
  chosen = (position + links.length) % links.length;
  for (const [i, link] of links.entries()) link.classList.toggle('chosen', i === chosen);
  links[chosen].scrollIntoView({ block: 'nearest' });
}

one('[data-search]').addEventListener('click', openSearch);
box.addEventListener('input', search);
box.addEventListener('keydown', (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    event.preventDefault();
    choose(chosen + step);
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    all('a', results)[chosen]?.click();
  }
});
dialog.addEventListener('click', (event) => {
  // A link to another part of this page does not load anything, so the box has to close.
  if (event.target === dialog || event.target.closest('a')) dialog.close();
});
addEventListener('keydown', (event) => {
  const isTyping = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
  if ((event.key === 'k' && (event.ctrlKey || event.metaKey)) || (event.key === '/' && !isTyping)) {
    event.preventDefault();
    void openSearch();
  }
});
