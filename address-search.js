// The address box in a flight's "Leaving from" form and Settings → Flights: type a few
// letters and pick a real place (Google Maps, through the server's flights placeSearch), so
// the drive to the airport can be worked out with traffic. Saved places come first. One set
// of listeners per container (wireAddressBoxes), so boxes drawn later (the cards redraw) just
// work. It looks like the event editor's Where box (place-suggest.js, .place-suggest).
// A pick fires `address-picked` on the box ({ placeId, address, name }); typing again lets go
// of it and fires `address-cleared`.
import { escapeHTML as esc } from './household-model.js';

export function addressBoxHTML({ key, label, placeId = '', address = '', placeholder = 'Search an address or place' } = {}) {
  const list = `${String(key || 'address').replace(/[^\w-]/g, '')}-places`;
  return `<div class="address-box place-suggest-wrap" data-address-box>
    <label class="field"><span>${esc(label)}</span><input type="text" data-address-query role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${list}" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="search" value="${esc(address)}" placeholder="${esc(placeholder)}" /></label>
    <input type="hidden" data-address-id value="${esc(placeId)}" /><input type="hidden" data-address-text value="${esc(address)}" />
    <div class="place-suggest" id="${list}" role="listbox" aria-label="${esc(label)} suggestions" data-address-list hidden></div>
  </div>`;
}
// The picked place ({ placeId, address }), or null; and whatever is typed.
export const addressValue = box => { const placeId = box?.querySelector('[data-address-id]')?.value || ''; return placeId ? { placeId, address:box.querySelector('[data-address-text]')?.value || '' } : null; };
export const addressQuery = box => box?.querySelector('[data-address-query]')?.value.trim() || '';
const newSession = () => (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`).slice(0, 36);

// search(query, session) → [{ placeId, name, detail, address }]; saved() → the same shape
// (home, saved airports' places, places other flights leave from).
export function wireAddressBoxes(root, { search = async () => [], saved = () => [], delay = 300 } = {}) {
  if (!root || root.dataset.addressWired) return; root.dataset.addressWired = '1';
  const state = new WeakMap();
  const of = box => { if (!state.has(box)) state.set(box, { items:[], active:-1, token:0, timer:null, session:null, problem:'' }); return state.get(box); };
  const parts = box => ({ input:box.querySelector('[data-address-query]'), list:box.querySelector('[data-address-list]') });
  const close = box => { const s = of(box), { input, list } = parts(box); s.items = []; s.active = -1; list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  function draw(box) {
    const s = of(box), { input, list } = parts(box);
    if ((!s.items.length && !s.problem) || document.activeElement !== input) { close(box); return; }
    list.innerHTML = s.items.map((item, i) => `<button type="button" id="${list.id}-${i}" class="place-option${i === s.active ? ' active' : ''}" role="option" aria-selected="${i === s.active}" tabindex="-1" data-address-option="${i}"><span aria-hidden="true">${item.saved ? '⭐' : '📍'}</span><span><strong>${esc(item.name)}</strong><small>${esc(item.detail || item.address || '')}</small></span></button>`).join('')
      + (s.problem && !s.items.some(i => !i.saved) ? `<p class="place-attrib is-problem">${esc(s.problem)}</p>` : s.items.some(i => !i.saved) ? '<p class="place-attrib">Results from Google Maps</p>' : '');
    list.hidden = false; input.setAttribute('aria-expanded', 'true');
    if (s.active >= 0) input.setAttribute('aria-activedescendant', `${list.id}-${s.active}`); else input.removeAttribute('aria-activedescendant');
  }
  const savedMatches = query => { const q = query.toLowerCase(); return (saved() || []).filter(p => p?.placeId && (!q || `${p.name} ${p.address}`.toLowerCase().includes(q))).slice(0, 4).map(p => ({ ...p, saved:true })); };
  async function suggest(box) {
    const s = of(box), query = parts(box).input.value.trim(), mine = ++s.token;
    s.items = savedMatches(query); s.active = -1; s.problem = ''; draw(box);
    if (query.length < 3) return;
    s.session ||= newSession();
    let found = [];
    try { found = await search(query, s.session) || []; } catch (error) { s.problem = error?.message || 'The search didn’t answer. Type how long the drive is instead.'; }
    if (mine !== s.token) return; // something newer was typed
    const seen = new Set(s.items.map(i => i.placeId));
    s.items = [...s.items, ...found.filter(f => f?.placeId && !seen.has(f.placeId))].slice(0, 7); draw(box);
  }
  function pick(box, index) {
    const s = of(box), item = s.items[index]; if (!item) return;
    const text = item.address || item.name;
    box.querySelector('[data-address-id]').value = item.placeId; box.querySelector('[data-address-text]').value = text;
    parts(box).input.value = text; s.token++; s.session = null; close(box);
    box.dispatchEvent(new CustomEvent('address-picked', { bubbles:true, detail:{ placeId:item.placeId, address:text, name:item.name, saved:!!item.saved } }));
  }
  const boxOf = event => event.target.closest?.('[data-address-box]');
  root.addEventListener('input', event => {
    if (!event.target.matches?.('[data-address-query]')) return;
    const box = boxOf(event), s = of(box), id = box.querySelector('[data-address-id]');
    if (id.value) { id.value = ''; box.querySelector('[data-address-text]').value = ''; box.dispatchEvent(new CustomEvent('address-cleared', { bubbles:true })); }
    clearTimeout(s.timer); s.timer = setTimeout(() => suggest(box), delay);
  });
  root.addEventListener('focusin', event => { if (event.target.matches?.('[data-address-query]') && !event.target.value.trim()) suggest(boxOf(event)); });
  root.addEventListener('focusout', event => { if (!event.target.matches?.('[data-address-query]')) return; const box = boxOf(event), input = event.target; setTimeout(() => { if (document.activeElement !== input) close(box); }, 150); });
  root.addEventListener('keydown', event => {
    if (!event.target.matches?.('[data-address-query]')) return;
    const box = boxOf(event), s = of(box), { list } = parts(box);
    if (list.hidden || !s.items.length) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); s.active = (s.active + 1) % s.items.length; draw(box); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); s.active = (s.active - 1 + s.items.length) % s.items.length; draw(box); }
    else if (event.key === 'Enter') { event.preventDefault(); pick(box, Math.max(0, s.active)); }   // Enter takes the first match
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(box); }
  });
  // pointerdown keeps the focus in the box, so it doesn't close before the tap lands.
  root.addEventListener('pointerdown', event => { if (event.target.closest?.('[data-address-list]')) event.preventDefault(); });
  root.addEventListener('click', event => { const option = event.target.closest?.('[data-address-option]'); if (option) pick(boxOf(event), Number(option.dataset.addressOption)); });
}
