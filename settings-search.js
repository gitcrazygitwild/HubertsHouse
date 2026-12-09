// Settings search: the box at the top of Settings narrows the cards as you type, and
// openSetting(id) jumps straight to one card from anywhere (⌘K, “Settings → Flights” links,
// any element with data-open-setting="cardId"). The section bar fills in the section you're
// reading as you scroll (a row of chips on a phone, a list down the side on a computer).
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

// Which section you're reading: the last one whose top has passed `line` (the bottom of the
// section bar), the first before any has, and the last once the page can't scroll further.
// sections: [{ id, top, height }] in page order; a hidden one has height 0.
export function currentSection(sections, line, atEnd = false) {
  const shown = sections.filter(s => s.height > 0);
  if (!shown.length) return null;
  if (atEnd) return shown.at(-1).id;
  let current = shown[0].id;
  for (const s of shown) if (s.top <= line) current = s.id;
  return current;
}
// The element Settings scrolls in: the page on a computer, the main column on a phone.
function scrollerOf(el) {
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return document.scrollingElement || document.documentElement;
}
// The section bar follows the page: the section you're reading is filled in (and scrolled
// into view on a phone, where the chips run off the edge). Tapping a chip marks it at once
// and holds it while the page glides there.
function initSectionBar(view) {
  const bar = view.querySelector('.settings-jump'); if (!bar) return;
  const chips = [...bar.querySelectorAll('[data-settings-jump]')];
  const groups = chips.map(chip => document.getElementById(chip.dataset.settingsJump)).filter(Boolean);
  let current = null, frame = 0, holdUntil = 0;
  const mark = id => {
    if (!id || id === current) return; current = id;
    for (const chip of chips) {
      const on = chip.dataset.settingsJump === id; chip.classList.toggle('is-current', on);
      if (on) chip.setAttribute('aria-current', 'true'); else chip.removeAttribute('aria-current');
    }
    const chip = chips.find(c => c.dataset.settingsJump === id);
    if (chip && bar.scrollWidth > bar.clientWidth + 1) bar.scrollTo?.({ left:Math.max(0, chip.offsetLeft - (bar.clientWidth - chip.offsetWidth) / 2), behavior:'smooth' });
  };
  const update = () => {
    frame = 0;
    if (view.classList.contains('hidden')) return;
    const scroller = scrollerOf(view), page = scroller === document.scrollingElement || scroller === document.documentElement;
    const top = page ? 0 : scroller.getBoundingClientRect().top, box = bar.getBoundingClientRect();
    const across = getComputedStyle(bar).flexDirection !== 'column', inset = page ? 0 : parseFloat(getComputedStyle(scroller).paddingTop) || 0;
    bar.classList.toggle('is-stuck', across && scroller.scrollTop > 0 && box.top <= top + inset + 2);   // it sticks inside the column's padding
    if (Date.now() < holdUntil) return;
    const line = (across ? box.bottom : top) + 32;
    const atEnd = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
    mark(currentSection(groups.map(g => { const r = g.getBoundingClientRect(); return { id:g.id, top:r.top, height:g.classList.contains('is-filtered-out') ? 0 : r.height }; }), line, atEnd));
  };
  const queue = () => { if (!frame) frame = requestAnimationFrame(update); };
  document.addEventListener('scroll', queue, { capture:true, passive:true });
  window.addEventListener('resize', queue);
  view.querySelector('#settingsSearch')?.addEventListener('input', queue);
  // A chip glides to its section (the address bar's #hash picks the page, so no plain links).
  // Cards fill in as they come into view, which can push the section further down on the way,
  // so it looks again twice as it lands and follows the section only if the section moved.
  // The moment you touch, scroll or press a key, it stops and leaves the page to you.
  let landing = 0;
  const letGo = () => { if (!landing) return; clearTimeout(landing); landing = 0; holdUntil = 0; queue(); };
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) document.addEventListener(type, letGo, { capture:true, passive:true });
  const jump = id => {
    const group = document.getElementById(id); if (!group) return;
    current = null; mark(id); holdUntil = Date.now() + 2500;
    const scroller = scrollerOf(view), page = scroller === document.scrollingElement || scroller === document.documentElement;
    const placeOf = () => group.getBoundingClientRect().top + scroller.scrollTop - (page ? 0 : scroller.getBoundingClientRect().top); // where it sits in the page
    let place = placeOf();
    const land = tries => {
      const now = placeOf();
      if (Math.abs(now - place) > 8) { place = now; group.scrollIntoView?.({ behavior:'smooth', block:'start' }); }
      if (tries > 0) landing = setTimeout(() => land(tries - 1), 650); else { landing = 0; holdUntil = 0; queue(); }
    };
    clearTimeout(landing); group.scrollIntoView?.({ behavior:'smooth', block:'start' });
    landing = setTimeout(() => land(2), 700);
  };
  bar.addEventListener('click', event => {
    const chip = event.target.closest('[data-settings-jump]'); if (!chip) return;
    event.preventDefault(); jump(chip.dataset.settingsJump);
  });
  mark(groups[0]?.id);
}

export function initSettingsSearch({ showView } = {}) {
  show = showView || null;
  const input = $('settingsSearch'), view = $('view-settings'); if (!input || !view) return;
  const count = $('settingsSearchCount'), empty = $('settingsEmpty'), index = settingsIndex();
  initSectionBar(view);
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
