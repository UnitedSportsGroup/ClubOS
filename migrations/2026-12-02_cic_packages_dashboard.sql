-- CIC 2027 packages: the team manager's DASHBOARD (Daniel, 2 Dec 2026).
--   * the manager lists the squad and the team officials
--   * a player registers on the squad link (or their own link), uploads proof of
--     birth (birth certificate or passport), then is led through the add-ons
--   * parents register on the team's PARENTS link, choose what they want and pay
--     their own trip; it never reduces the team balance
--   * add-ons gain video / photo / design; an item with no price takes interest
--
-- No BEGIN/COMMIT here: script/apply-cic-packages-dashboard.ts wraps it.

-- ── players: listed by the manager first, registered by the family after ──
ALTER TABLE cic_pkg_players ALTER COLUMN guardian_name  DROP NOT NULL;
ALTER TABLE cic_pkg_players ALTER COLUMN guardian_email DROP NOT NULL;
ALTER TABLE cic_pkg_players ALTER COLUMN guardian_phone DROP NOT NULL;
ALTER TABLE cic_pkg_players ADD COLUMN IF NOT EXISTS registered_at timestamptz;   -- NULL = on the manager's list, family has not registered
ALTER TABLE cic_pkg_players ADD COLUMN IF NOT EXISTS shirt_number  integer;
ALTER TABLE cic_pkg_players ADD COLUMN IF NOT EXISTS listed_by_manager boolean NOT NULL DEFAULT false;
UPDATE cic_pkg_players SET registered_at = created_at WHERE registered_at IS NULL AND guardian_email IS NOT NULL;
ALTER TABLE cic_pkg_players DROP CONSTRAINT IF EXISTS cic_pkg_player_shirt;
ALTER TABLE cic_pkg_players ADD CONSTRAINT cic_pkg_player_shirt CHECK (shirt_number IS NULL OR shirt_number BETWEEN 0 AND 99);
-- A registered player always has a date of birth and a guardian we can reach.
ALTER TABLE cic_pkg_players DROP CONSTRAINT IF EXISTS cic_pkg_player_registered_complete;
ALTER TABLE cic_pkg_players ADD CONSTRAINT cic_pkg_player_registered_complete CHECK (
  registered_at IS NULL OR (date_of_birth IS NOT NULL AND guardian_name IS NOT NULL AND guardian_email IS NOT NULL AND guardian_phone IS NOT NULL)
);

-- ── proof of birth: a child's identity document. Private storage key, never a
--    public URL; opened by staff only, and every open is written down. ──
CREATE TABLE IF NOT EXISTS cic_pkg_player_docs (
  id              serial PRIMARY KEY,
  player_id       integer NOT NULL REFERENCES cic_pkg_players(id) ON DELETE RESTRICT,
  doc_type        text NOT NULL CHECK (doc_type IN ('birth_certificate','passport')),
  storage_key     text,                       -- NULL once the file has been destroyed
  storage_backend text NOT NULL,
  mime            text NOT NULL,
  size_bytes      integer NOT NULL CHECK (size_bytes > 0),
  checksum        text NOT NULL,
  status          text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','verified','rejected')),
  reviewed_at     timestamptz,
  reviewed_by_user_id integer REFERENCES users(id) ON DELETE RESTRICT,
  review_note     text,
  replaced_at     timestamptz,                -- the family uploaded a newer one
  purged_at       timestamptz,
  uploaded_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cic_pkg_doc_review_pair CHECK ((status = 'uploaded') = (reviewed_at IS NULL) AND (reviewed_at IS NULL) = (reviewed_by_user_id IS NULL)),
  CONSTRAINT cic_pkg_doc_purge_pair CHECK ((purged_at IS NULL) = (storage_key IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS cic_pkg_one_current_doc ON cic_pkg_player_docs (player_id) WHERE replaced_at IS NULL;

CREATE TABLE IF NOT EXISTS cic_pkg_doc_views (
  id         serial PRIMARY KEY,
  doc_id     integer NOT NULL REFERENCES cic_pkg_player_docs(id) ON DELETE RESTRICT,
  user_id    integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  viewed_at  timestamptz NOT NULL DEFAULT now()
);

-- ── team officials (coach, manager, physio…) ──
CREATE TABLE IF NOT EXISTS cic_pkg_officials (
  id          serial PRIMARY KEY,
  booking_id  integer NOT NULL REFERENCES cic_pkg_bookings(id) ON DELETE RESTRICT,
  name        text NOT NULL,
  role        text NOT NULL,
  email       text,
  phone       text,
  removed_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cic_pkg_officials_booking_idx ON cic_pkg_officials (booking_id);

-- ── parents: their own link, their own trip, their own money ──
-- A database default, so a booking written by the code that is live while this
-- migration lands still gets one. gen_random_uuid() is 122 random bits.
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS parents_token text DEFAULT replace(gen_random_uuid()::text, '-', '');
UPDATE cic_pkg_bookings SET parents_token = replace(gen_random_uuid()::text, '-', '') WHERE parents_token IS NULL;
ALTER TABLE cic_pkg_bookings ALTER COLUMN parents_token SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cic_pkg_bookings_parents_token ON cic_pkg_bookings (parents_token);

CREATE TABLE IF NOT EXISTS cic_pkg_parents (
  id             serial PRIMARY KEY,
  booking_id     integer NOT NULL REFERENCES cic_pkg_bookings(id) ON DELETE RESTRICT,
  token          text NOT NULL UNIQUE,
  name           text NOT NULL,
  email          text NOT NULL,
  phone          text NOT NULL,
  player_name    text,                         -- whose family, as they typed it
  adults         integer NOT NULL CHECK (adults BETWEEN 1 AND 12),
  choices        jsonb NOT NULL,               -- what they picked, as priced
  lines          jsonb NOT NULL,               -- the priced lines, frozen
  per_adult_cents integer NOT NULL CHECK (per_adult_cents >= 0),
  total_cents    integer NOT NULL CHECK (total_cents >= 0),   -- what CIC invoices them (never flights)
  on_request     text[] NOT NULL DEFAULT '{}', -- chosen, price not known yet
  withdrawn_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cic_pkg_parent_total CHECK (total_cents = per_adult_cents * adults)
);
CREATE INDEX IF NOT EXISTS cic_pkg_parents_booking_idx ON cic_pkg_parents (booking_id);

-- No more than 80 parent parties on one team (bounds what a leaked link can do).
CREATE OR REPLACE FUNCTION cic_pkg_enforce_parents() RETURNS trigger AS $$
DECLARE n integer;
BEGIN
  PERFORM 1 FROM cic_pkg_bookings WHERE id = NEW.booking_id FOR UPDATE;
  SELECT count(*) INTO n FROM cic_pkg_parents WHERE booking_id = NEW.booking_id;
  IF n >= 80 THEN RAISE EXCEPTION 'cic_pkg_parents_full' USING ERRCODE = 'check_violation'; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS cic_pkg_parents_cap ON cic_pkg_parents;
CREATE TRIGGER cic_pkg_parents_cap BEFORE INSERT ON cic_pkg_parents
  FOR EACH ROW EXECUTE FUNCTION cic_pkg_enforce_parents();

-- ── payments: a parent's money is its own column and never touches the balance ──
ALTER TABLE cic_pkg_payments ADD COLUMN IF NOT EXISTS parent_id integer REFERENCES cic_pkg_parents(id) ON DELETE RESTRICT;
ALTER TABLE cic_pkg_payments ADD COLUMN IF NOT EXISTS parent_cents integer NOT NULL DEFAULT 0;
ALTER TABLE cic_pkg_payments DROP CONSTRAINT IF EXISTS cic_pkg_payments_kind_check;
ALTER TABLE cic_pkg_payments ADD CONSTRAINT cic_pkg_payments_kind_check CHECK (kind IN ('deposit','instalment','balance','player','parent'));
ALTER TABLE cic_pkg_payments DROP CONSTRAINT IF EXISTS cic_pkg_pay_something;
ALTER TABLE cic_pkg_payments ADD CONSTRAINT cic_pkg_pay_something CHECK (amount_cents + extras_cents + parent_cents > 0);
ALTER TABLE cic_pkg_payments DROP CONSTRAINT IF EXISTS cic_pkg_pay_refund_le;
ALTER TABLE cic_pkg_payments ADD CONSTRAINT cic_pkg_pay_refund_le CHECK (refunded_cents <= amount_cents + extras_cents + parent_cents);
ALTER TABLE cic_pkg_payments DROP CONSTRAINT IF EXISTS cic_pkg_pay_extras_player;
ALTER TABLE cic_pkg_payments ADD CONSTRAINT cic_pkg_pay_extras_player CHECK (extras_cents = 0 OR kind IN ('player','parent'));
ALTER TABLE cic_pkg_payments DROP CONSTRAINT IF EXISTS cic_pkg_pay_parent_kind;
ALTER TABLE cic_pkg_payments ADD CONSTRAINT cic_pkg_pay_parent_kind CHECK (
  (kind = 'parent') = (parent_id IS NOT NULL) AND parent_cents >= 0
  AND (kind = 'parent' OR parent_cents = 0)
  AND (kind <> 'parent' OR amount_cents = 0)       -- a parent never pays off the TEAM balance
);

CREATE OR REPLACE FUNCTION cic_pkg_check_payment() RETURNS trigger AS $$
DECLARE b cic_pkg_bookings%ROWTYPE;
BEGIN
  SELECT * INTO b FROM cic_pkg_bookings WHERE id = NEW.booking_id;
  IF NEW.kind = 'deposit' AND NEW.amount_cents <> b.deposit_cents THEN
    RAISE EXCEPTION 'cic_pkg_deposit_amount' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.kind = 'deposit' AND now() > b.expires_at THEN
    RAISE EXCEPTION 'cic_pkg_hold_expired' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.kind <> 'deposit' AND b.deposit_paid_at IS NULL THEN
    RAISE EXCEPTION 'cic_pkg_no_deposit' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.player_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM cic_pkg_players p WHERE p.id = NEW.player_id AND p.booking_id = NEW.booking_id
  ) THEN
    RAISE EXCEPTION 'cic_pkg_player_booking' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM cic_pkg_parents p WHERE p.id = NEW.parent_id AND p.booking_id = NEW.booking_id
  ) THEN
    RAISE EXCEPTION 'cic_pkg_parent_booking' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- ── add-ons: video, photo and design packages; interest in what has no price yet ──
ALTER TABLE cic_pkg_extras DROP CONSTRAINT IF EXISTS cic_pkg_extras_category_check;
ALTER TABLE cic_pkg_extras ADD CONSTRAINT cic_pkg_extras_category_check
  CHECK (category IN ('merch','meal','experience','promo','video','photo','design'));

CREATE TABLE IF NOT EXISTS cic_pkg_interest (
  id          serial PRIMARY KEY,
  player_id   integer NOT NULL REFERENCES cic_pkg_players(id) ON DELETE RESTRICT,
  extra_id    integer NOT NULL REFERENCES cic_pkg_extras(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (player_id, extra_id)
);

-- No price is set for these three: nobody has decided one. They show as
-- "tell me when it's ready" until staff type a price in ClubOS → CIC → Packages.
INSERT INTO cic_pkg_extras (organization_id, category, name, description, partner, price_cents, source_note, sort) VALUES
  (5, 'video',  'Video package',          'Footage of your player''s games at CIC 2027. What''s included is being finalised.', 'CIC Media', NULL, 'No price decided (2 Dec 2026). Set it here to put it on sale.', 50),
  (5, 'photo',  'Photo package',          'Photos of your player from the tournament, taken by the CIC media team. What''s included is being finalised.', 'CIC Media', NULL, 'No price decided (2 Dec 2026). Set it here to put it on sale.', 60),
  (5, 'design', 'Graphic design package', 'A designed graphic of your player from CIC 2027. What''s included is being finalised.', 'CIC Media', NULL, 'No price decided (2 Dec 2026). Set it here to put it on sale.', 70)
ON CONFLICT (organization_id, name) DO NOTHING;

ALTER TABLE cic_pkg_player_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_doc_views   ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_officials   ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_parents     ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_interest    ENABLE ROW LEVEL SECURITY;
