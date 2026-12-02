-- CIC 2027 packages: the partner catalogue, allotments and holds (portal
-- walkthrough with Legacy Sport, 2 Dec 2026).
--   * accommodation providers and their room types, each with a rate and an
--     allotment (rooms per night); vehicle providers and their vehicles, each
--     with a daily rate and a fleet count; insurance options per vehicle provider
--   * holds: a submitted booking holds its rooms and vehicles at once, first in
--     first served, enforced HERE so two teams can never take the last room
--   * settings: dinner delivery fee, margin per package, the Legacy Sport contact
--   * bookings: check-in/check-out, travel, flights handover, deposit due date;
--     a booking no longer lapses after 14 days (overdue is derived, staff decide)
--
-- No BEGIN/COMMIT here: script/apply-cic-packages-catalog.ts wraps it.

CREATE TABLE IF NOT EXISTS cic_pkg_providers (
  id               serial PRIMARY KEY,
  organization_id  integer NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  kind             text NOT NULL CHECK (kind IN ('stay','vehicle')),
  name             text NOT NULL,
  blurb            text,
  photo_url        text,
  website          text,
  perks            text[] NOT NULL DEFAULT '{}',
  active           boolean NOT NULL DEFAULT true,
  sort             integer NOT NULL DEFAULT 0,
  UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS cic_pkg_rooms (
  id           serial PRIMARY KEY,
  provider_id  integer NOT NULL REFERENCES cic_pkg_providers(id) ON DELETE RESTRICT,
  name         text NOT NULL,
  sleeps       integer NOT NULL CHECK (sleeps BETWEEN 1 AND 20),
  rate_cents   integer CHECK (rate_cents IS NULL OR rate_cents > 0),   -- per room per night; NULL = to come
  basis        text NOT NULL DEFAULT 'quoted' CHECK (basis IN ('2026','quoted','meeting','est','checked')),
  note         text,
  photo_url    text,
  allotment    integer NOT NULL DEFAULT 0 CHECK (allotment >= 0),      -- rooms held for CIC, per night
  active       boolean NOT NULL DEFAULT true,
  sort         integer NOT NULL DEFAULT 0,
  UNIQUE (provider_id, name)
);

CREATE TABLE IF NOT EXISTS cic_pkg_vehicles (
  id           serial PRIMARY KEY,
  provider_id  integer NOT NULL REFERENCES cic_pkg_providers(id) ON DELETE RESTRICT,
  name         text NOT NULL,
  seats        integer CHECK (seats IS NULL OR seats BETWEEN 0 AND 60),
  rate_cents   integer CHECK (rate_cents IS NULL OR rate_cents > 0),   -- per vehicle per day, after the CIC discount
  basis        text NOT NULL DEFAULT 'quoted' CHECK (basis IN ('2026','quoted','meeting','est','checked')),
  note         text,
  photo_url    text,
  fleet        integer NOT NULL DEFAULT 0 CHECK (fleet >= 0),          -- vehicles available to CIC teams, per day
  active       boolean NOT NULL DEFAULT true,
  sort         integer NOT NULL DEFAULT 0,
  UNIQUE (provider_id, name)
);

CREATE TABLE IF NOT EXISTS cic_pkg_insurance (
  id           serial PRIMARY KEY,
  provider_id  integer NOT NULL REFERENCES cic_pkg_providers(id) ON DELETE RESTRICT,
  name         text NOT NULL,
  daily_cents  integer CHECK (daily_cents IS NULL OR daily_cents >= 0), -- per vehicle per day; NULL = to come
  basis        text NOT NULL DEFAULT 'quoted' CHECK (basis IN ('2026','quoted','meeting','est','checked')),
  excess       text NOT NULL,
  note         text,
  is_default   boolean NOT NULL DEFAULT false,
  active       boolean NOT NULL DEFAULT true,
  sort         integer NOT NULL DEFAULT 0,
  UNIQUE (provider_id, name)
);
CREATE UNIQUE INDEX IF NOT EXISTS cic_pkg_insurance_one_default ON cic_pkg_insurance (provider_id) WHERE is_default;

CREATE TABLE IF NOT EXISTS cic_pkg_settings (
  organization_id    integer PRIMARY KEY REFERENCES organizations(id) ON DELETE RESTRICT,
  dinner_drop_cents  integer NOT NULL DEFAULT 6000 CHECK (dinner_drop_cents >= 0),
  -- % added to supplier items per package (never the entry fee). CUFC's own
  -- figure is NOT decided (Ryan's call): every package starts at 0.
  margins            jsonb NOT NULL DEFAULT '{"entry":0,"base":0,"legacy":0}',
  legacy_contact     jsonb,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cic_pkg_margins_shape CHECK (
    (margins->>'entry')::numeric BETWEEN 0 AND 100 AND (margins->>'base')::numeric BETWEEN 0 AND 100 AND (margins->>'legacy')::numeric BETWEEN 0 AND 100)
);

-- ── bookings ──
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS checkin date;
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS checkout date;
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS travel text CHECK (travel IS NULL OR travel IN ('fly','ferry','drive'));
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS flights_status text NOT NULL DEFAULT 'none' CHECK (flights_status IN ('none','requested','confirmed'));
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS legacy_flights_cents integer NOT NULL DEFAULT 0 CHECK (legacy_flights_cents >= 0);
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS deposit_due_on date;     -- NULL for Legacy until flights are confirmed
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS margin_pct numeric NOT NULL DEFAULT 0;
ALTER TABLE cic_pkg_bookings ADD COLUMN IF NOT EXISTS depart_from text;   -- where a flying team leaves from (for Legacy Sport)
-- A booking no longer lapses after 14 days: it is confirmed on submit and the
-- deposit is due by a date. Overdue is derived; cancelling is a staff decision.
ALTER TABLE cic_pkg_bookings DROP CONSTRAINT IF EXISTS cic_pkg_hold_is_14_days;
ALTER TABLE cic_pkg_groups ADD COLUMN IF NOT EXISTS deposit_due_on date;

-- ── parents: adults and children ──
ALTER TABLE cic_pkg_parents ADD COLUMN IF NOT EXISTS children integer NOT NULL DEFAULT 0 CHECK (children BETWEEN 0 AND 12);
ALTER TABLE cic_pkg_parents DROP CONSTRAINT IF EXISTS cic_pkg_parents_adults_check;
ALTER TABLE cic_pkg_parents ADD CONSTRAINT cic_pkg_parents_adults_check CHECK (adults BETWEEN 0 AND 12);
ALTER TABLE cic_pkg_parents DROP CONSTRAINT IF EXISTS cic_pkg_parent_someone;
ALTER TABLE cic_pkg_parents ADD CONSTRAINT cic_pkg_parent_someone CHECK (adults + children >= 1);
ALTER TABLE cic_pkg_parents DROP CONSTRAINT IF EXISTS cic_pkg_parent_total;

-- ── holds: rooms and vehicles, first in first served ──
CREATE TABLE IF NOT EXISTS cic_pkg_holds (
  id           serial PRIMARY KEY,
  booking_id   integer NOT NULL REFERENCES cic_pkg_bookings(id) ON DELETE RESTRICT,
  parent_id    integer REFERENCES cic_pkg_parents(id) ON DELETE RESTRICT,
  kind         text NOT NULL CHECK (kind IN ('room','vehicle')),
  room_id      integer REFERENCES cic_pkg_rooms(id) ON DELETE RESTRICT,
  vehicle_id   integer REFERENCES cic_pkg_vehicles(id) ON DELETE RESTRICT,
  qty          integer NOT NULL CHECK (qty > 0),
  start_date   date NOT NULL,
  end_date     date NOT NULL,           -- exclusive: the check-out day
  released_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cic_pkg_hold_dates CHECK (end_date > start_date),
  CONSTRAINT cic_pkg_hold_item CHECK ((kind = 'room') = (room_id IS NOT NULL) AND (kind = 'vehicle') = (vehicle_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS cic_pkg_holds_room_idx ON cic_pkg_holds (room_id) WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS cic_pkg_holds_vehicle_idx ON cic_pkg_holds (vehicle_id) WHERE released_at IS NULL;
CREATE INDEX IF NOT EXISTS cic_pkg_holds_booking_idx ON cic_pkg_holds (booking_id);

-- 🔴 The allotment is enforced by the database: the item row is locked, then
-- every night of the new hold is checked against what is already held. Two
-- teams pressing Submit at once queue on the lock; the second is refused.
CREATE OR REPLACE FUNCTION cic_pkg_check_hold() RETURNS trigger AS $$
DECLARE cap integer; d date; used integer;
BEGIN
  IF NEW.released_at IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.released_at IS NULL AND NEW.qty <= OLD.qty
     AND NEW.start_date >= OLD.start_date AND NEW.end_date <= OLD.end_date THEN RETURN NEW; END IF;
  IF NEW.kind = 'room' THEN
    SELECT allotment INTO cap FROM cic_pkg_rooms WHERE id = NEW.room_id FOR UPDATE;
  ELSE
    SELECT fleet INTO cap FROM cic_pkg_vehicles WHERE id = NEW.vehicle_id FOR UPDATE;
  END IF;
  d := NEW.start_date;
  WHILE d < NEW.end_date LOOP
    SELECT coalesce(sum(qty), 0) INTO used FROM cic_pkg_holds h
     WHERE h.released_at IS NULL AND h.id IS DISTINCT FROM NEW.id
       AND h.kind = NEW.kind
       AND (CASE WHEN NEW.kind = 'room' THEN h.room_id = NEW.room_id ELSE h.vehicle_id = NEW.vehicle_id END)
       AND h.start_date <= d AND h.end_date > d;
    IF used + NEW.qty > cap THEN
      RAISE EXCEPTION 'cic_pkg_sold_out:%:%', NEW.kind, coalesce(NEW.room_id, NEW.vehicle_id) USING ERRCODE = 'check_violation';
    END IF;
    d := d + 1;
  END LOOP;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS cic_pkg_holds_check ON cic_pkg_holds;
CREATE TRIGGER cic_pkg_holds_check BEFORE INSERT OR UPDATE ON cic_pkg_holds
  FOR EACH ROW EXECUTE FUNCTION cic_pkg_check_hold();

-- Payments: a late deposit is accepted (overdue is for a human to chase, never
-- a reason to refuse money), and a parent may pay for their own trip before
-- the team's deposit lands.
CREATE OR REPLACE FUNCTION cic_pkg_check_payment() RETURNS trigger AS $$
DECLARE b cic_pkg_bookings%ROWTYPE;
BEGIN
  SELECT * INTO b FROM cic_pkg_bookings WHERE id = NEW.booking_id;
  IF NEW.kind = 'deposit' AND NEW.amount_cents <> b.deposit_cents THEN
    RAISE EXCEPTION 'cic_pkg_deposit_amount' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.kind NOT IN ('deposit','parent') AND b.deposit_paid_at IS NULL THEN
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

ALTER TABLE cic_pkg_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_rooms     ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_vehicles  ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_insurance ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_settings  ENABLE ROW LEVEL SECURITY;
ALTER TABLE cic_pkg_holds     ENABLE ROW LEVEL SECURITY;

-- ── seed: only what partners have actually told us ──
INSERT INTO cic_pkg_settings (organization_id, legacy_contact) VALUES
  (5, '{"name":"Richard Gorrett","company":"Legacy Sport","email":"rich@legacysport.co.nz","phone":"022 455 9102"}')
ON CONFLICT (organization_id) DO NOTHING;

INSERT INTO cic_pkg_providers (organization_id, kind, name, blurb, photo_url, website, perks, sort) VALUES
  (5, 'stay', 'Drifter', 'Hotel and backpackers in Christchurch.', NULL, 'https://www.drifter.co.nz', '{}', 10),
  (5, 'stay', 'The Commodore', 'Hotel by Christchurch Airport.', 'https://packages.cicyouth.com/packages/img/commodore.jpg', 'https://www.commodorehotel.co.nz', '{}', 20),
  (5, 'stay', 'North South Holiday Park', 'Holiday park cabins and units.', NULL, 'https://www.northsouthholidaypark.co.nz', '{}', 30),
  (5, 'vehicle', 'Touchdown Rentals', 'Vans 1.6 km from Christchurch Airport.', NULL, 'https://www.touchdownrentals.co.nz', '{"15% off for CIC teams, already in the price"}', 10),
  (5, 'vehicle', 'Hireace', 'Minibuses and vans for CIC teams.', NULL, 'https://www.hireace.co.nz', '{"Free additional driver","No credit card fees","Flexible cancellation","24-hour roadside assistance","15% off for CIC teams, already in the price"}', 20),
  (5, 'vehicle', 'TRIP Rental Cars', 'Cars from Hireace''s sister company.', NULL, 'https://www.triprentalcars.co.nz', '{"Hireace''s sister company","15% off for CIC teams, already in the price"}', 30)
ON CONFLICT (organization_id, name) DO NOTHING;

INSERT INTO cic_pkg_rooms (provider_id, name, sleeps, rate_cents, basis, note, allotment, sort)
SELECT p.id, '4-bed room', 4, 24000, 'checked',
  'Public rate checked on Booking.com in October 2026 ($230 to $255 a night on the tournament dates). The Drifter''s 2027 partner rate is still to come. Allotment is a placeholder.', 30, 10
FROM cic_pkg_providers p WHERE p.organization_id = 5 AND p.name = 'Drifter'
ON CONFLICT (provider_id, name) DO NOTHING;

INSERT INTO cic_pkg_vehicles (provider_id, name, seats, rate_cents, basis, note, fleet, sort)
SELECT p.id, v.name, v.seats, v.rate, v.basis, v.note, v.fleet, v.sort
FROM cic_pkg_providers p JOIN (VALUES
  ('Touchdown Rentals', '12-seat Toyota Hiace', 12, 24000, 'quoted', 'Touchdown, after the 15% CIC discount. Fleet count is a placeholder.', 8, 10),
  ('Touchdown Rentals', '8-seat Mercedes Vito', 8, 30000, 'quoted', 'Touchdown, after the 15% CIC discount. Fleet count is a placeholder.', 8, 20),
  ('Hireace', '12-seater minibus', 12, NULL, 'quoted', 'Hireace rate to come (15% off with code CIC15).', 0, 10),
  ('Hireace', '10-seater minibus', 10, NULL, 'quoted', 'Hireace rate to come (15% off with code CIC15).', 0, 20),
  ('Hireace', 'Shuttle / luggage trailer', 0, NULL, 'quoted', 'Hireace rate to come.', 0, 30),
  ('TRIP Rental Cars', '7-seater SUV', 7, NULL, 'quoted', 'TRIP rate to come.', 0, 10),
  ('TRIP Rental Cars', 'People mover', NULL, NULL, 'quoted', 'TRIP rate and seats to come.', 0, 20),
  ('TRIP Rental Cars', 'Sedan', 5, NULL, 'quoted', 'TRIP rate to come.', 0, 30)
) AS v(provider, name, seats, rate, basis, note, fleet, sort) ON v.provider = p.name AND p.organization_id = 5
ON CONFLICT (provider_id, name) DO NOTHING;

-- Hireace's cover options, from the walkthrough. Prices are PLACEHOLDERS until
-- Hireace sends the real numbers (Ryan, 2 Dec 2026).
INSERT INTO cic_pkg_insurance (provider_id, name, daily_cents, basis, excess, note, is_default, sort)
SELECT p.id, i.name, i.daily, i.basis, i.excess, i.note, i.def, i.sort
FROM cic_pkg_providers p JOIN (VALUES
  ('Hireace', 'Bronze', 0, 'quoted', '$4,950 on a minibus', 'Basic cover, included for drivers aged 25 and over.', true, 10),
  ('Hireace', 'Excess-free cover', 5900, 'est', '$0', 'About $59 per vehicle per day. Price to confirm with Hireace.', false, 20),
  ('Hireace', 'Silver', NULL, 'est', 'To confirm', 'Price to come from Hireace.', false, 30),
  ('Hireace', 'Gold', NULL, 'est', 'To confirm', 'Price to come from Hireace.', false, 40),
  ('Hireace', 'Platinum', NULL, 'est', '$0', 'Covers everything except underbody, overbody and water damage. Most hirers take it. Price to come.', false, 50)
) AS i(provider, name, daily, basis, excess, note, def, sort) ON i.provider = p.name AND p.organization_id = 5
ON CONFLICT (provider_id, name) DO NOTHING;
