ALTER TABLE admins ADD COLUMN discord_id text UNIQUE
  CHECK (discord_id ~ '^[1-9][0-9]{16,19}$');
ALTER TABLE admins DROP COLUMN digest;
DELETE FROM admin_sessions;
ALTER TABLE admin_sessions ADD COLUMN discord_id text NOT NULL;
CREATE TABLE admin_oauth_states (
  state_hash text PRIMARY KEY,
  verifier_hash text NOT NULL,
  expires timestamptz NOT NULL
);
CREATE INDEX admin_oauth_states_expiry ON admin_oauth_states(expires);
