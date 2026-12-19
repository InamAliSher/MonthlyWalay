-- Monthly Walay sync relay schema (Cloudflare D1 / SQLite).
-- Ciphertext ops only; auth_hash is SHA-256 of the bearer token.
-- Apply to a fresh database:
--   wrangler d1 execute monthly-walay-sync --remote --file worker/schema.sql
-- Note: CREATE TABLE IF NOT EXISTS does not retrofit CHECK/CASCADE
-- onto a database created from an older schema. That is safe: the
-- relay handler enforces the same bounds and deletes ops explicitly.
CREATE TABLE IF NOT EXISTS households (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 8 AND 128),
  auth_hash TEXT NOT NULL CHECK (
    length(auth_hash) = 64 AND auth_hash NOT GLOB '*[^0-9a-f]*'
  ),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  op_id TEXT NOT NULL CHECK (length(op_id) BETWEEN 8 AND 200),
  ciphertext TEXT NOT NULL CHECK (
    length(ciphertext) BETWEEN 38 AND 1048576
    AND ciphertext NOT GLOB '*[^A-Za-z0-9_-]*'
  ),
  UNIQUE (household_id, op_id)
);
-- Cursor pulls scan one household in seq order.
CREATE INDEX IF NOT EXISTS ops_household_seq ON ops (household_id, seq);
