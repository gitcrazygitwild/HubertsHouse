// Settings search: the box at the top of Settings narrows the cards as you type, and
// openSetting(id) jumps straight to one card from anywhere (⌘K, “Settings → Flights” links,
// any element with data-open-setting="cardId").
// A card is found by its title, eyebrow, group, the short description under its title and
// the words in its data-keywords (other names people use: “dark mode”, “white noise”…).
// The text inside each card's live panel is left out, so a status line doesn't match.
const $ = id => document.getElementById(id);
let show = null;

export const normalizeSearch = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, '\'').toLowerCase();
// “flights” finds “flight”, “speakers” finds “speaker”.
const stem = word => word.length > 3 ? word.replace(/([^s])s$/, '$1') : word;
export const searchWords = query => normalizeSearch(query).split(/[^a-z0-9']+/).filter(Boolean).map(stem);

// Every Settings card, in page order: { id, card, group, groupName, icon, title, eyebrow, keywords, text }.
export function settingsIndex(root = document) {
  return [...root.querySelectorAll('#view-settings .settings-card')].map(card => {
    const group = card.closest('.settings-group'), heading = group?.querySelector('.settings-group-title');
    const icon = heading?.querySelector('span')?.textContent.trim() || '⚙';
    const groupName = (heading?.textContent || '').replace(icon, '').replace(/\s+/g, ' ').trim();
    const title = card.dataset.title || card.querySelector('h2')?.textContent.replace(/\s+/g, ' ').trim() || '';
    const eyebrow = card.querySelector('.eyebrow')?.textContent.trim() || '';
    const keywords = card.dataset.keywords || '';
    const about = [...card.children].filter(el => el.tagName === 'P').map(p => p.textContent).join(' ');
    const shownTitle = card.querySelector('h2')?.textContent || ''; // still searchable when data-title renames it
    return { id:card.id, card, group:group?.id || '', groupName, icon, title, eyebrow, keywords, text:normalizeSearch([title, shownTitle, eyebrow, groupName, keywords, about].join(' ')) };
  });
}
// Every word of the query appears somewhere in the card's text.
export function matchesSetting(entry, query) {
  const words = searchWords(query);
  return words.length > 0 && words.every(word => entry.text.includes(word));
}
export function findSettings(query, index = settingsIndex()) {
  return String(query || '').trim() ? index.filter(entry => matchesSetting(entry, query)) : index;
}

function reveal(card) {
  card.scrollIntoView?.({ behavior:'smooth', block:'start' });
  card.classList.remove('is-found'); void card.offsetWidth; card.classList.add('is-found');
  setTimeout(() => card.classList.remove('is-found'), 2200);
}
// Opens Settings at one card (clearing any search first) and gives it a brief glow.
export function openSetting(id) {
  const card = document.getElementById(id); if (!card?.classList.contains('settings-card')) return false;
  const input = $('settingsSearch'); if (input?.value) { input.value = ''; input.dispatchEvent(new Event('input')); }
  show?.('settings');
  requestAnimationFrame(() => reveal(card));
  return true;
}

export function initSettingsSearch({ showView } = {}) {
  show = showView || null;
  const input = $('settingsSearch'), view = $('view-settings'); if (!input || !view) return;
  const count = $('settingsSearchCount'), empty = $('settingsEmpty'), index = settingsIndex();
  const visible = entry => !entry.card.classList.contains('is-filtered-out') && !entry.card.hidden;
  const apply = () => {
    const q = input.value.trim(), hits = new Set(findSettings(q, index).map(entry => entry.card));
    for (const entry of index) entry.card.classList.toggle('is-filtered-out', !hits.has(entry.card));
    for (const group of view.querySelectorAll('.settings-group')) {
      const any = index.some(entry => entry.group === group.id && visible(entry));
      group.classList.toggle('is-filtered-out', !any);
      view.querySelector(`[data-settings-jump="${group.id}"]`)?.classList.toggle('is-filtered-out', !any);
    }
    const shown = index.filter(visible).length;
    view.classList.toggle('is-searching', !!q); view.classList.toggle('is-empty', !!q && !shown);
    if (count) count.textContent = q && shown ? `${shown} ${shown === 1 ? 'match' : 'matches'}` : '';
    if (empty) { empty.hidden = !q || shown > 0; const echo = empty.querySelector('[data-settings-query]'); if (echo) echo.textContent = q; }
  };
  input.addEventListener('input', apply);
  input.addEventListener('search', apply);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && input.value) { event.preventDefault(); input.value = ''; apply(); }
    else if (event.key === 'Enter') { event.preventDefault(); const first = index.find(visible); if (first) { input.blur(); reveal(first.card); } }
  });
  // “/” focuses this box while Settings is open (app.js keyboard shortcuts).
  document.addEventListener('click', event => {
    const link = event.target.closest?.('[data-open-setting]');
    if (link) { event.preventDefault(); link.closest('dialog[open]')?.close(); openSetting(link.dataset.openSetting); return; }
    if (event.target.closest?.('[data-settings-find]')) { input.scrollIntoView?.({ behavior:'smooth', block:'center' }); input.focus({ preventScroll:true }); }
  });
}
