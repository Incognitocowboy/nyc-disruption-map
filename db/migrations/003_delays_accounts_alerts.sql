-- When we first saw an incident. Alerts for saved places only fire for
-- incidents that appear after the place was saved.
ALTER TABLE incidents ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX incidents_created ON incidents (created_at DESC) WHERE status = 'active';

-- ---------------------------------------------------------------------------
-- Live subway: predicted arrivals and per-line delay, rebuilt every minute
-- from GTFS-realtime trip updates. No NOTIFY trigger here: these change on
-- every poll, and the map refreshes them on its own timer.
-- ---------------------------------------------------------------------------
CREATE TABLE subway_arrivals (
  station_id  text NOT NULL,           -- parent station, e.g. A27
  route_id    text NOT NULL,
  direction   char(1) NOT NULL,        -- N | S
  trip_key    text NOT NULL,
  headsign    text,
  arrival_at  timestamptz NOT NULL,
  delay_s     integer,                 -- null when the trip isn't in the static schedule
  PRIMARY KEY (station_id, trip_key, direction)
);
CREATE INDEX subway_arrivals_station ON subway_arrivals (station_id, arrival_at);

CREATE TABLE line_status (
  route_id        text PRIMARY KEY,
  trains          integer NOT NULL,    -- trains with predictions right now
  matched         integer NOT NULL,    -- of those, matched to the schedule
  median_delay_s  integer,
  p90_delay_s     integer,
  late_trains     integer NOT NULL,    -- 5+ minutes behind schedule
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Accounts: passwordless sign-in by emailed link.
-- Only hashes of tokens are stored.
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL UNIQUE CHECK (email = lower(email)),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE login_tokens (
  token_hash  text PRIMARY KEY,
  email       text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

-- ---------------------------------------------------------------------------
-- Saved places and alerts.
-- ---------------------------------------------------------------------------
CREATE TABLE places (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label         text NOT NULL,
  address       text NOT NULL,
  geom          geometry(Point, 4326) NOT NULL,
  radius_m      integer NOT NULL DEFAULT 500 CHECK (radius_m BETWEEN 100 AND 3000),
  categories    incident_category[] NOT NULL DEFAULT '{}',   -- empty = all
  min_severity  smallint NOT NULL DEFAULT 2 CHECK (min_severity BETWEEN 1 AND 3),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX places_geom ON places USING gist (geom);
CREATE INDEX places_user ON places (user_id);

CREATE TABLE push_subscriptions (
  endpoint    text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh      text NOT NULL,
  auth        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id     uuid NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  incident_id  uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  distance_m   integer NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  pushed_at    timestamptz,
  read_at      timestamptz,
  UNIQUE (place_id, incident_id)
);
CREATE INDEX notifications_user ON notifications (user_id, created_at DESC);
