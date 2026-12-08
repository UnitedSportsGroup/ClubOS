-- SIU Performance: ONE way in (Daniel, 8 Dec 2026: "add to home screen, request access, enter their details
-- and that's it — no invite links"). The request carries the password the person chose (scrypt hash only);
-- approval turns it into the login, so no email is ever needed. Staff ask the same way and are approved in ClubOS.
-- Additive. No BEGIN/COMMIT here: the apply script owns the transaction.
alter table perf_access_requests add column if not exists password_hash text;
alter table perf_access_requests add column if not exists kind text not null default 'player';
alter table perf_access_requests drop constraint if exists perf_access_requests_kind_check;
alter table perf_access_requests add constraint perf_access_requests_kind_check check (kind in ('player','staff'));
alter table perf_access_requests add column if not exists staff_role text;
alter table perf_access_requests drop constraint if exists perf_access_requests_staff_role_check;
alter table perf_access_requests add constraint perf_access_requests_staff_role_check
  check (staff_role is null or (kind = 'staff' and staff_role in ('coach','physio','performance')));
-- A hash is only kept while the request is open; a decision clears it.
alter table perf_access_requests drop constraint if exists perf_access_requests_hash_only_pending;
alter table perf_access_requests add constraint perf_access_requests_hash_only_pending
  check (password_hash is null or status = 'pending');
