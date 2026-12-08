-- SIU Performance: a player asks for access, staff approve (Daniel, 8 Dec 2026: "add the request access").
--  * A request is NOT an account. Nothing a stranger types reaches the check-in until a
--    performance-staff member approves it; approval puts the player on the squad and
--    creates the login, then emails the set-password link.
--  * The request form never emails the address typed into it (no spam relay); only the
--    approval does, and that is a staff action.
-- Additive. No BEGIN/COMMIT here: the apply script owns the transaction.
create table if not exists perf_access_requests (
  id serial primary key,
  organization_id integer not null references organizations(id) on delete restrict,
  first_name text not null,
  last_name text,
  email text not null,
  phone text,
  status text not null default 'pending',
  held_reason text,                       -- set = looked automated; stored, shown, never notified
  ip text,
  user_agent text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by_user integer references users(id) on delete restrict,
  decided_by_account integer references perf_athlete_accounts(id) on delete restrict,
  account_id integer references perf_athlete_accounts(id) on delete restrict,
  constraint perf_access_requests_status_check check (status in ('pending','approved','declined')),
  constraint perf_access_requests_decided_check check ((status = 'pending') = (decided_at is null)),
  constraint perf_access_requests_approved_has_account check (status <> 'approved' or account_id is not null),
  constraint perf_access_requests_email_check check (email = lower(email) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')
);
-- One open request per email per club: asking twice updates the first, never queues a second.
create unique index if not exists perf_access_requests_one_pending
  on perf_access_requests (organization_id, email) where status = 'pending';
create index if not exists perf_access_requests_org_status on perf_access_requests (organization_id, status, created_at desc);
create index if not exists perf_access_requests_ip on perf_access_requests (ip, created_at);
alter table perf_access_requests enable row level security;
