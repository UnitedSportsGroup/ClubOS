-- Camp shirt orders: one United Prints job per camp that hands out shirts, kept in step with
-- the paid sign-ups by server/camp-shirt-orders.ts. This table only LINKS a camp (or a group of
-- camps sharing one shirt run) to its print order and remembers the list last written, so a
-- change can be told apart from no change. The sizes themselves are always read live from the
-- registrations; nothing here is the truth about who gets a shirt.
--
-- print_order_id NULL with a row present = Dima deleted the job on purpose: the sweep never
-- makes it again (ON DELETE SET NULL, never CASCADE, or the next sweep would quietly recreate it).

CREATE TABLE IF NOT EXISTS camp_shirt_orders (
  group_key       text PRIMARY KEY,
  print_order_id  integer REFERENCES print_orders(id) ON DELETE SET NULL,
  tally_json      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS camp_shirt_orders_order_uq ON camp_shirt_orders (print_order_id) WHERE print_order_id IS NOT NULL;

ALTER TABLE camp_shirt_orders ENABLE ROW LEVEL SECURITY;
