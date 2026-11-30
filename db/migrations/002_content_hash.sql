-- Lets the upsert skip rows whose content didn't change, so a feed polled
-- every minute doesn't fire hundreds of NOTIFYs (and map refreshes) for
-- alerts that are identical to last time.
ALTER TABLE incidents ADD COLUMN content_hash text;
