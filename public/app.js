const $ = (s) => document.querySelector(s);
const form = $('#filters'), grid = $('#grid'), dialog = $('#detail');
const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const day = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'long', timeZone: 'Europe/Amsterdam' });
const STATUS = { binnenkort: 'Binnenkort te koop', beschikbaar: 'Beschikbaar', onder_bod: 'Onder bod of optie', verkocht_ov: 'Verkocht o.v.', verkocht: 'Verkocht', verdwenen: 'Niet meer online', huur: 'Te huur' };
let listings = [], names = {};

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* opslag uitgeschakeld */ } },
};
const favs = new Set(store.get('favs') ?? []);

/** Bouwt elementen zonder innerHTML, want alle tekst komt van externe sites. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k in node && !k.startsWith('aria')) node[k] = v; else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false && c !== ''));
  return node;
}
const price = (l) => (l.price ? `${euro.format(l.price)} ${l.price_suffix ?? ''}`.trim() : 'Prijs op aanvraag');
const photo = (src, alt, lazy = true) => el('img', { alt, loading: lazy ? 'lazy' : 'eager', decoding: 'async', onerror() { this.remove(); }, src });

function card(l) {
  const dropped = l.old_price && l.price && Number(l.old_price) > l.price;
  const facts = [l.living_area && `${l.living_area} m²`, l.plot_area && `perceel ${l.plot_area} m²`, l.bedrooms && `${l.bedrooms} slpk`, l.energy_label && `label ${l.energy_label}`];
  const fav = el('button', {
    type: 'button', className: 'fav', 'aria-label': `${l.address} bewaren`, 'aria-pressed': String(favs.has(l.url)),
    onclick() {
      if (!favs.delete(l.url)) favs.add(l.url);
      store.set('favs', [...favs]);
      if (form.fav.checked) return render();
      fav.setAttribute('aria-pressed', String(favs.has(l.url)));
      fav.textContent = favs.has(l.url) ? '♥' : '♡';
    },
  }, favs.has(l.url) ? '♥' : '♡');
  return el('article', { className: 'card' },
    el('button', { type: 'button', className: 'open', onclick: () => { location.hash = l.id; } },
      el('span', { className: 'photo' }, l.image && photo(l.image, '')),
      el('span', { className: 'body' },
        el('span', { className: 'price' }, price(l), dropped && ' ', dropped && el('s', {}, euro.format(l.old_price))),
        el('span', { className: 'address' }, l.address),
        el('span', { className: 'muted' }, [l.postcode?.replace(/^(\d{4})/, '$1 '), l.city].filter(Boolean).join(' ')),
        el('span', {}, facts.filter(Boolean).join(', ')),
        el('span', { className: 'muted' }, `${names[l.agency]}, gezien ${day.format(new Date(l.first_seen))}`))),
    el('div', { className: 'badges' },
      l.is_new ? el('span', { className: 'badge new' }, 'Nieuw') : null,
      l.status !== 'beschikbaar' && el('span', { className: 'badge' }, STATUS[l.status])),
    fav);
}

function render() {
  const f = Object.fromEntries(new FormData(form));
  const q = f.q.trim().toLowerCase().replace(/\s+/g, ' ');
  const shown = listings.filter((l) =>
    (!q || `${l.address} ${l.postcode} ${l.postcode?.replace(/(\d{4})/, '$1 ')} ${l.city}`.toLowerCase().includes(q))
    && l.distance_m <= Number(f.radius)
    && (!f.min || l.price >= Number(f.min)) && (!f.max || (l.price && l.price <= Number(f.max)))
    && (!f.area || l.living_area >= Number(f.area)) && (!f.beds || l.bedrooms >= Number(f.beds))
    && (!f.agency || l.agency === f.agency)
    && (!f.available || ['beschikbaar', 'binnenkort'].includes(l.status))
    && (!f.fav || favs.has(l.url)));
  const by = { asc: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity), desc: (a, b) => (b.price ?? 0) - (a.price ?? 0), area: (a, b) => (b.living_area ?? 0) - (a.living_area ?? 0) }[f.sort];
  if (by) shown.sort(by);
  store.set('filters', { ...f, available: Boolean(f.available), fav: Boolean(f.fav) });
  const fresh = shown.filter((l) => l.is_new).length;
  $('#summary').textContent = `${shown.length} ${shown.length === 1 ? 'woning' : 'woningen'}${fresh ? `, ${fresh} nieuw deze week` : ''}`;
  grid.replaceChildren(...(shown.length ? shown.map(card)
    : [el('p', { className: 'empty' }, listings.length ? 'Geen woningen met deze filters. Maak ze ruimer of wis ze.' : 'Nog geen woningen verzameld. De eerste ronde duurt enkele uren.')]));
}

async function showDetail() {
  const l = listings.find((x) => String(x.id) === location.hash.slice(1));
  if (!l) { if (dialog.open) dialog.close(); return; }
  const gallery = el('div', { className: 'gallery', tabIndex: 0, 'aria-label': 'Foto’s, scroll opzij' }, l.image && photo(l.image, `Foto 1 van ${l.address}`, false));
  const extra = el('div', {}, el('p', { className: 'muted' }, 'Omschrijving laden…'));
  const facts = [['Woonoppervlakte', l.living_area && `${l.living_area} m²`], ['Perceel', l.plot_area && `${l.plot_area} m²`], ['Kamers', l.rooms], ['Slaapkamers', l.bedrooms], ['Bouwjaar', l.build_year], ['Energielabel', l.energy_label], ['Type', l.type], ['Status', STATUS[l.status]]];
  dialog.replaceChildren(
    el('button', { type: 'button', className: 'close', 'aria-label': 'Sluiten', onclick: () => dialog.close() }, '✕'),
    gallery,
    el('div', { className: 'info' },
      el('h2', { id: 'd-title' }, l.address),
      el('p', { className: 'muted' }, [l.postcode?.replace(/^(\d{4})/, '$1 '), l.city].filter(Boolean).join(' ')),
      el('p', { className: 'price' }, price(l)),
      el('div', { className: 'links' },
        el('a', { className: 'primary', href: l.url, target: '_blank', rel: 'noopener noreferrer' }, `Bekijk bij ${names[l.agency]}`),
        el('a', { href: `https://www.google.com/maps/search/?api=1&query=${l.lat},${l.lon}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open op kaart')),
      el('dl', { className: 'facts' }, facts.filter(([, v]) => v).map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, String(v))))),
      extra));
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  try {
    const res = await fetch(`/api/listings/${l.id}`);
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    gallery.append(...d.images.slice(1).map((src, i) => photo(src, `Foto ${i + 2} van ${l.address}`)));
    extra.replaceChildren(
      ...(d.events.length ? [el('h3', {}, 'Wijzigingen'), el('ul', {}, d.events.map((e) => el('li', {}, `${day.format(new Date(e.at))}: ${e.kind === 'price'
        ? `prijs van ${euro.format(e.old_value)} naar ${euro.format(e.new_value)}` : `${STATUS[e.old_value]} werd ${STATUS[e.new_value]}`}`)))] : []),
      el('h3', {}, 'Omschrijving'), el('p', { className: 'desc' }, d.description ?? 'Geen omschrijving gevonden.'));
  } catch {
    extra.replaceChildren(el('p', {}, 'De omschrijving kon niet worden geladen. Sluit dit venster en probeer het opnieuw.'));
  }
}

function agencyRow(a) {
  const text = a.blocked ? 'Site weert automatisch bezoek, bekijk zelf'
    : a.last_success ? `Bijgewerkt op ${day.format(new Date(a.last_success))}${a.last_error ? ', deels mislukt' : ''}`
      : a.last_error ? 'Nog niet gelukt, wordt opnieuw geprobeerd' : 'Eerste ronde loopt';
  return el('li', {}, el('a', { href: a.site, target: '_blank', rel: 'noopener noreferrer' }, a.name),
    el('span', { className: a.last_success && !a.last_error ? 'good' : 'muted' }, text));
}

for (const p of [150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 1000]) {
  for (const s of [form.min, form.max]) s.append(new Option(euro.format(p * 1000), p * 1000));
}
$('#toggle').onclick = (e) => e.target.setAttribute('aria-expanded', String($('#more').classList.toggle('open')));
form.addEventListener('input', render);
form.addEventListener('submit', (e) => e.preventDefault());
form.addEventListener('reset', () => setTimeout(render));
dialog.addEventListener('close', () => { if (location.hash) history.replaceState(null, '', location.pathname); });
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
addEventListener('hashchange', showDetail);

try {
  const res = await fetch('/api/listings');
  if (!res.ok) throw new Error(res.status);
  const data = await res.json();
  listings = data.listings;
  names = Object.fromEntries(data.agencies.map((a) => [a.id, a.name]));
  form.agency.append(...data.agencies.filter((a) => !a.blocked).map((a) => new Option(a.name, a.id)));
  $('#agencies').replaceChildren(...data.agencies.map(agencyRow));
  for (const [k, v] of Object.entries(store.get('filters') ?? {})) {
    const input = form.elements[k];
    if (input) input[input.type === 'checkbox' ? 'checked' : 'value'] = v;
  }
  render();
  showDetail();
} catch {
  $('#summary').textContent = 'De woningen konden niet worden geladen. Ververs de pagina om het opnieuw te proberen.';
}
