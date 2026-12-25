CREATE TABLE agencies (
  id TEXT PRIMARY KEY,
  last_run TEXT,            -- datum van de laatst gestarte ronde
  last_success TEXT,        -- laatste ronde waarin alle overzichtspagina's lukten
  baseline_run TEXT,        -- eerste geslaagde ronde; woningen van daarna zijn "nieuw"
  last_error TEXT,
  last_error_at TEXT,
  next_fetch_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE queue (
  url TEXT PRIMARY KEY,
  agency TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('list', 'detail')),
  run TEXT NOT NULL,
  card_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  not_before INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'done', 'failed'))
);
CREATE INDEX queue_open ON queue (state, agency, kind, not_before);

CREATE TABLE listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agency TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL,
  postcode TEXT,
  city TEXT,
  lat REAL,
  lon REAL,
  distance_m INTEGER,       -- afstand tot de plaatsgrens van Oss, 0 = in Oss, NULL = onbekend
  status TEXT NOT NULL,     -- binnenkort | beschikbaar | onder_bod | verkocht_ov | verkocht | huur | verdwenen
  price INTEGER,
  price_suffix TEXT,
  type TEXT,
  living_area INTEGER,
  plot_area INTEGER,
  rooms INTEGER,
  bedrooms INTEGER,
  build_year INTEGER,
  energy_label TEXT,
  description TEXT,
  images TEXT NOT NULL DEFAULT '[]',
  card_hash TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  detail_at TEXT NOT NULL
);
CREATE INDEX listings_area ON listings (status, distance_m);
CREATE INDEX listings_agency ON listings (agency, last_seen);

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id INTEGER NOT NULL REFERENCES listings (id),
  at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('price', 'status')),
  old_value TEXT,
  new_value TEXT
);
CREATE INDEX events_listing ON events (listing_id, at);
