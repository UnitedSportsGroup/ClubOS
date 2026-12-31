-- A one-off link for a named staff member to sign an agreement FOR THE CLUB
-- without a ClubOS login (/club-sign/<token>). One use, expires, tied to a
-- user: the signature is recorded against that person exactly as if they had
-- pressed "Open a link" themselves. Kept as rows (never deleted) = the audit.
CREATE TABLE IF NOT EXISTS esign_club_sign_invites (
  id            serial PRIMARY KEY,
  template_id   integer NOT NULL REFERENCES esign_templates(id) ON DELETE RESTRICT,
  user_id       integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  token         text NOT NULL UNIQUE,
  created_by    integer REFERENCES users(id) ON DELETE RESTRICT,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  used_ip       text,
  used_agent    text,
  CHECK (length(token) >= 20),
  CHECK (expires_at > created_at)
);
ALTER TABLE esign_club_sign_invites ENABLE ROW LEVEL SECURITY;
