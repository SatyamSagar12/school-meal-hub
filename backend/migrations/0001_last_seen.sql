-- Adds "last seen" to logins (for the platform overview). Run once on databases created before it:
--   bunx wrangler d1 execute mdm --remote --file migrations/0001_last_seen.sql
ALTER TABLE users ADD COLUMN last_seen_at TEXT;
