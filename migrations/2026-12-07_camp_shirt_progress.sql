-- Camp shirts: how many Dima has done per size, a note per size, and when the list was last checked.
--
-- progress_json is keyed by SIZE ('' = size not given), never by line id: the sweep rewrites the
-- size lines while the job is being set up, and a count kept on a line would vanish with it.
--   { "<size>": { "done": 5, "note": "white tees from stock", "by": "Dima ...", "at": "<iso>" } }
-- synced_at = the last time the sweep compared this job with the bookings (every sweep, change or
-- not). updated_at stays "the last time the list actually changed".
-- NULL synced_at = never checked since this column existed, shown as "not checked yet", never as now.

ALTER TABLE camp_shirt_orders ADD COLUMN IF NOT EXISTS synced_at timestamptz;
ALTER TABLE camp_shirt_orders ADD COLUMN IF NOT EXISTS progress_json jsonb NOT NULL DEFAULT '{}'::jsonb;
