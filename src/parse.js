import { REGION } from './agencies.js';

const TAG = `(?:[^>"']|"[^"]*"|'[^']*')*`;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', sup2: '²', sup3: '³', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', eacute: 'é', euml: 'ë', iuml: 'ï', egrave: 'è', ouml: 'ö', uuml: 'ü', bull: '•', deg: '°', middot: '·', ldquo: '“', rdquo: '”' };

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
    if (e[0] !== '#') return ENTITIES[e] ?? all;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const strip = (html) => html
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style|svg|noscript|title)\b[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<sup>\s*([23])\s*<\/sup>/gi, (_, n) => (n === '2' ? '²' : '³'));

/** Zichtbare tekst als lijst van losse tekstblokken. */
export function lines(html) {
  return decode(strip(html).replace(new RegExp(`<${TAG}>`, 'g'), '\n'))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l && !/^[:|]$/.test(l));
}

export function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const SOLD = /\b(verkocht(?! onder voorbehoud| o\.?v)|verhuurd|te huur)\b/i;

/** Haalt woninglinks en vervolgpagina's uit een overzichtspagina. */
export function parseList(html, agency, pageUrl) {
  const pages = new Set(agency.pages?.(html) ?? []);
  const cards = new Map();
  const parts = strip(html).split(new RegExp(`<a\\b(${TAG})>`, 'i'));
  let previous = '';
  for (let i = 1; i < parts.length; i += 2) {
    const href = parts[i].match(/\bhref\s*=\s*["']([^"']*)["']/i)?.[1];
    const before = i === 1 ? '' : lines(parts[i - 1]).join(' ');
    let url = null;
    try { url = href ? new URL(decode(href), pageUrl) : null; } catch { /* ongeldige href */ }
    if (url && url.host === new URL(agency.site).host) {
      url.hash = '';
      if (agency.next?.test(url.href)) pages.add(url.href);
      else if (agency.link.test(url.href)) {
        const text = agency.context === 'before' ? before : lines(parts[i + 1]).join(' ');
        // Zelfde woning kan meerdere links hebben (foto, titel, knop): voeg de teksten samen.
        cards.set(url.href, `${cards.get(url.href) ?? ''} ${text}`.trim());
        previous = url.href;
        continue;
      }
    }
    // Tekst achter een knop binnen dezelfde kaart hoort nog bij de vorige woning.
    if (previous && agency.context !== 'before' && !href?.replace('#', '')) {
      cards.set(previous, `${cards.get(previous)} ${lines(parts[i + 1]).join(' ')}`);
    } else previous = '';
  }
  const items = [];
  for (const [url, text] of cards) {
    const place = `${decodeURIComponent(url).replace(/[-_/]/g, ' ')} ${text}`.slice(0, 600);
    if (REGION.test(place)) items.push({ url, sold: !agency.noCards && SOLD.test(text), hash: hash(text.slice(0, 600)) });
  }
  return { total: cards.size, items, pages: [...pages] };
}

const meta = (html, name) => {
  for (const [tag] of html.matchAll(new RegExp(`<meta\\b${TAG}>`, 'gi'))) {
    if (new RegExp(`(?:property|name)\\s*=\\s*["']${name}["']`, 'i').test(tag)) {
      const m = tag.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      return decode(m?.[1] ?? m?.[2] ?? '').trim();
    }
  }
  return '';
};

function cleanTitle(html) {
  const raw = meta(html, 'og:title') || decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  return raw.split(/\s+[|–]\s+|\s+-\s+(?=[A-Z])/)[0]
    .replace(/^(te koop|verkocht( onder voorbehoud)?|onder (bod|optie)|nieuw)\s*:\s*/i, '')
    .replace(/:\s.*$/, '').replace(/\s+in\s+(?=[A-Z'])/, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeStatus(s) {
  const v = s.toLowerCase();
  if (/verhuurd|te huur|huur/.test(v)) return 'huur';
  if (/verkocht (onder|o\.?v)/.test(v)) return 'verkocht_ov';
  if (/verkocht/.test(v)) return 'verkocht';
  if (/onder (bod|optie)|gereserveerd/.test(v)) return 'onder_bod';
  if (/binnenkort|verwacht/.test(v)) return 'binnenkort';
  if (/beschikbaar|te koop|nieuw/.test(v)) return 'beschikbaar';
  return null;
}
const STATUS_LINE = /^(nieuw( in verkoop)?|te koop|beschikbaar|binnenkort( te koop| in de verkoop)?|onder (bod|optie)|verkocht( onder voorbehoud| o\.?v\.?)?|verhuurd|te huur)$/i;

const num = (s) => { const n = Number(String(s ?? '').replace(/\./g, '')); return Number.isFinite(n) && n > 0 ? Math.round(n) : null; };

const STOP = /^(kenmerken|overdracht|lees (meer|minder)|\.\.\.|toon (meer|minder)|meer lezen|(bekijk de )?volledige omschrijving|foto's|plattegrond|locatie|kaart|media|delen|contact|e-mailen|bellen)$/i;

const words = (s) => ({ twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7 })[s?.toLowerCase()] ?? null;

const END = /^(ook te koop bij|filter aanbod|vul alle verplichte velden)/i;

export function parseDetail(html, agency, url) {
  const all = lines(html);
  const title = cleanTitle(html);
  // Alles vóór het adres is menu; dat bevat woorden als "Verkocht" en "Te koop".
  const street = title.match(/^(?:\S+\s{1,2})?(.*?\d+)/)?.[1]?.toLowerCase() ?? title.toLowerCase();
  // Twee regels marge: soms staat "5341 AA Oss" net boven de straat.
  const start = Math.max(0, all.findIndex((l) => l.toLowerCase().includes(street)) - 2);
  // Daarna volgen vergelijkbare woningen, zoekfilters en formulieren met andermans prijzen.
  const end = all.findIndex((l, i) => i > start + 2 && END.test(l));
  const body = all.slice(start, end < 0 ? undefined : end);
  const text = body.join('\n');

  const field = (label, value) => {
    const re = new RegExp(`(?:^|\\n)[^\\p{L}\\n]*(?:${label})\\s*:?\\s*(?:ca\\.?|circa)?\\s*(${value})`, 'iu');
    return text.match(re)?.[1] ?? null;
  };
  const area = '[\\d.]+(?=(?:,\\d+)?\\s*m)';

  const priceMatch = text.match(/€\s*([\d.]{6,})(?:,-+|,00)?\s*(k\.?\s?k\.?|v\.?o\.?n\.?|kosten koper|vrij op naam)/i)
    ?? text.match(/vraagprijs\s*:?\s*€\s*([\d.]{6,})/i);
  const pc = text.match(/\b([1-9]\d{3})\s?([A-Z]{2})\b(?:[\s,]+([\p{L}'’ -]{2,30}))?/u);

  const status = agency.status?.(url)
    ?? (normalizeStatus(field('status', '[^\\n]+') ?? '')
    ?? normalizeStatus(body.slice(0, 80).find((l) => STATUS_LINE.test(l)) ?? '')
    ?? 'beschikbaar');
  const rental = !priceMatch && /(?:^|\n)huurprijs\b/i.test(text);

  const images = new Map();
  const raw = html.replace(/\\\//g, '/').replace(/&(?:amp|#0?38);/g, '&');
  for (const m of raw.matchAll(agency.image)) if (!images.has(m[1])) {
    images.set(m[1], new URL(agency.fullSize ? m[0].replace(/-\d+x\d+(?=\.\w+$)/, '') : m[0], url).href);
  }

  // Vaak staat er eerst een ingekorte en daarna de volledige omschrijving: neem het langste blok.
  let desc = '';
  let run = [];
  for (const l of [...body, 'kenmerken']) {
    if (STOP.test(l)) {
      const block = run.join('\n');
      if (block.length > desc.length) desc = block;
      run = [];
    } else if (run.length || l.length > 120) run.push(l);
  }

  const stated = num(field('(?:gebruiks|woon)?oppervlakte wonen|woonoppervlakte|woonoppervlak|woning', area)
    ?? text.match(/woonopp\w*[^\d\n]{0,40}([\d.]+)\s*m/i)?.[1]);
  const plot = num(field('perceel(?:s?oppervlakte)?', area) ?? text.match(/(?:^|\n)([\d.]+)\s*m²\s*\n?\s*perceel/i)?.[1]);
  const living = stated ?? num(text.match(/(?:^|\n)([\d.]+)\s*m²?(?=\n)/)?.[1]);
  const bedrooms = num(text.match(/(?:^|\n)(\d+) slaapkamers?\b/i)?.[1]
    ?? field('(?:aantal )?slaapkamers', '\\d+') ?? text.match(/(?:^|\n)(\d+)\s*slaapkamers?\b/i)?.[1])
    // Laatste redmiddel: "drie ruime slaapkamers" in de omschrijving.
    ?? words(text.match(/\b(twee|drie|vier|vijf|zes|zeven) (?:[\p{L}]+ ){0,2}slaapkamers\b/iu)?.[1]);
  return {
    title, status: rental ? 'huur' : status,
    query: [title, agency.cityFromPage && pc ? `${pc[1]}${pc[2]} ${pc[3] ?? ''}` : ''].join(' ').trim(),
    price: num(priceMatch?.[1]),
    price_suffix: priceMatch?.[2] ? (/^v/i.test(priceMatch[2]) ? 'v.o.n.' : 'k.k.') : null,
    type: field('(?:soort|type) (?:woonhuis|appartement|woning|object)|objecttype', '[^\\n]{3,50}')?.replace(/[\s,]+$/, '') ?? null,
    living_area: living === plot && !stated ? null : living,
    plot_area: plot,
    rooms: num(field('(?:aantal )?kamers', '\\d+')),
    bedrooms,
    build_year: num(text.match(/bouwjaar\s*:?\s*(?:ca\.?|circa)?\s*(\d{4})/i)?.[1]),
    energy_label: (field('energie(?:label|klasse)', 'A\\+*|[B-G]')
      ?? text.match(/energielabel:?\s+(A\+*|[B-G])(?![\p{L}])/u)?.[1])?.toUpperCase() ?? null,
    description: desc.slice(0, 12000) || meta(html, 'og:description') || meta(html, 'description') || null,
    images: [...images.values()].slice(0, 60),
  };
}
