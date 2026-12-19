CREATE TABLE IF NOT EXISTS households (
  id TEXT PRIMARY KEY,
  auth_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ops (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id TEXT NOT NULL REFERENCES households(id),
  op_id TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  UNIQUE (household_id, op_id)
);
CREATE INDEX IF NOT EXISTS ops_household_seq ON ops (household_id, seq);
