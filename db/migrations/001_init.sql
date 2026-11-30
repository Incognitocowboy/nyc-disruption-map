CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Static transit geometry (loaded from MTA GTFS static zips). Real-time
-- alerts only name route_id / stop_id, so these tables are how an alert
-- gets a place on the map.
-- ---------------------------------------------------------------------------
CREATE TABLE transit_stops (
  agency_id   text NOT NULL,
  stop_id     text NOT NULL,
  parent_id   text,
  name        text NOT NULL,
  geom        geometry(Point, 4326) NOT NULL,
  PRIMARY KEY (agency_id, stop_id)
);
CREATE INDEX transit_stops_geom ON transit_stops USING gist (geom);

CREATE TABLE transit_routes (
  agency_id   text NOT NULL,
  route_id    text NOT NULL,
  short_name  text,
  long_name   text,
  color       text,
  mode        text NOT NULL,           -- subway | bus | rail
  geom        geometry(MultiLineString, 4326),
  PRIMARY KEY (agency_id, route_id)
);
CREATE INDEX transit_routes_geom ON transit_routes USING gist (geom);

-- ---------------------------------------------------------------------------
-- Incidents: one row per disruption, whatever the source. Ingestion upserts
-- on (source, external_id), so re-running a feed never duplicates.
-- ---------------------------------------------------------------------------
CREATE TYPE incident_category AS ENUM
  ('power', 'transit', 'water', 'heat', 'streetlight', 'traffic_signal',
   'gas', 'internet', 'cell', 'weather', 'other');

CREATE TYPE incident_status AS ENUM ('active', 'resolved');

CREATE TABLE incidents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source          text NOT NULL,       -- mta | nyc311 | nws | utility | user
  external_id     text NOT NULL,
  category        incident_category NOT NULL,
  severity        smallint NOT NULL DEFAULT 2 CHECK (severity BETWEEN 1 AND 3),
  title           text NOT NULL,
  description     text,
  status          incident_status NOT NULL DEFAULT 'active',
  started_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  affected_count  integer,             -- customers out, households, etc.
  routes          text[] NOT NULL DEFAULT '{}',
  geom            geometry(Geometry, 4326),
  raw             jsonb,
  UNIQUE (source, external_id)
);
CREATE INDEX incidents_geom ON incidents USING gist (geom);
CREATE INDEX incidents_active ON incidents (status, updated_at DESC);
CREATE INDEX incidents_category ON incidents (category) WHERE status = 'active';

-- Neighbors confirming a user report ("affected here too").
CREATE TABLE confirmations (
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  client_id   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (incident_id, client_id)
);

-- One row per source, written by the worker after every run.
CREATE TABLE source_runs (
  source        text PRIMARY KEY,
  last_run_at   timestamptz,
  last_ok_at    timestamptz,
  last_error    text,
  active_count  integer NOT NULL DEFAULT 0,
  upserted      integer NOT NULL DEFAULT 0,
  resolved      integer NOT NULL DEFAULT 0,
  duration_ms   integer
);

-- Live updates: every change to incidents pings listeners with the id, so
-- the web app can push it over Server-Sent Events.
CREATE FUNCTION notify_incident_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('incident_changed',
    json_build_object('id', COALESCE(NEW.id, OLD.id), 'op', TG_OP)::text);
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER incidents_notify
  AFTER INSERT OR UPDATE OR DELETE ON incidents
  FOR EACH ROW EXECUTE FUNCTION notify_incident_change();

