// config/db.js  |  SQLite database (one file, no server to install)
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// Where the database file lives. Change it with DB_PATH in .env
// (use DB_PATH=:memory: for a throw-away database while testing).
const dbPath =
  process.env.DB_PATH === ':memory:'
    ? ':memory:'
    : path.resolve(__dirname, '..', process.env.DB_PATH || 'data/lost_found.db');

if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON'); // make links between tables (user -> items) enforced

// The tables are created automatically the first time the server starts.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    lrn        TEXT UNIQUE,                 -- empty for teachers/staff (many NULLs are allowed)
    password   TEXT NOT NULL,
    role       TEXT NOT NULL DEFAULT 'student'
               CHECK (role IN ('student', 'teacher', 'staff', 'admin')),
    token_version INTEGER NOT NULL DEFAULT 0, -- goes up on a password change; older logins stop working
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS lost_items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_name   TEXT NOT NULL,
    category    TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    keywords    TEXT NOT NULL DEFAULT '[]', -- a JSON list, e.g. ["black","leather"]
    date_lost   TEXT NOT NULL,              -- YYYY-MM-DD
    location    TEXT NOT NULL,
    image       TEXT,                       -- uploaded file name
    status      TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'matched', 'returned')),
    reference_id TEXT,                      -- LST-2026-000001
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS found_items (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category     TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    keywords     TEXT NOT NULL DEFAULT '[]',
    date_found   TEXT NOT NULL,             -- YYYY-MM-DD
    location     TEXT NOT NULL,
    image        TEXT,
    matched_with INTEGER REFERENCES lost_items(id) ON DELETE SET NULL,
    match_score  INTEGER,
    status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'matched', 'returned')),
    returned_at  TEXT,
    reference_id TEXT,                      -- FND-2026-000001
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  -- Last number handed out for each kind (LST / FND) and year.
  -- It only ever goes up, so a number is never used twice, even after a report is deleted.
  CREATE TABLE IF NOT EXISTS reference_counters (
    kind        TEXT    NOT NULL,
    year        INTEGER NOT NULL,
    last_number INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (kind, year)
  );

  CREATE INDEX IF NOT EXISTS idx_lost_user     ON lost_items(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_lost_status   ON lost_items(status, category);
  CREATE INDEX IF NOT EXISTS idx_found_user    ON found_items(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_found_status  ON found_items(status, category);
`);

// Databases created by an earlier version don't have the newest column yet: add it once.
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
if (!userColumns.includes('token_version')) {
  db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
}

// ---------- Claim Verification Question (added in a later version) ----------
// Older databases get the new columns/table once; no existing record is touched.
//  lost_items.verification_question  the owner's private question (shown to the finder who claims)
//  lost_items.verification_answer    the answer, stored ONLY as a bcrypt hash
//  found_items.claim_verified_at     when the finder answered correctly (NULL = not yet)
//  claim_attempts                    every answer a finder tried (used for the attempt limit)
//  found_items.manual_requested_at   the finder asked for Manual Verification (NULL = never asked)
//  found_items.manual_request_reason why they cannot answer the question
//  found_items.manual_request_evidence  extra information / evidence they gave (optional)
const lostColumns = db.prepare('PRAGMA table_info(lost_items)').all().map((column) => column.name);
if (!lostColumns.includes('verification_question')) {
  db.exec('ALTER TABLE lost_items ADD COLUMN verification_question TEXT');
}
if (!lostColumns.includes('verification_answer')) {
  db.exec('ALTER TABLE lost_items ADD COLUMN verification_answer TEXT');
}
const foundColumns = db.prepare('PRAGMA table_info(found_items)').all().map((column) => column.name);
if (!foundColumns.includes('claim_verified_at')) {
  db.exec('ALTER TABLE found_items ADD COLUMN claim_verified_at TEXT');
}
['manual_requested_at', 'manual_request_reason', 'manual_request_evidence'].forEach((column) => {
  if (!foundColumns.includes(column)) db.exec(`ALTER TABLE found_items ADD COLUMN ${column} TEXT`);
});
db.exec(`
  CREATE TABLE IF NOT EXISTS claim_attempts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    lost_id    INTEGER NOT NULL REFERENCES lost_items(id) ON DELETE CASCADE,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    found_id   INTEGER,                      -- kept even if the found report is deleted later
    success    INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_claim_attempts ON claim_attempts(lost_id, user_id, success, created_at);
`);

// ---------- Reference IDs: LST-2026-000001 (lost) and FND-2026-000001 (found) ----------
const bumpCounter = db.prepare(`
  INSERT INTO reference_counters (kind, year, last_number) VALUES (?, ?, 1)
  ON CONFLICT (kind, year) DO UPDATE SET last_number = last_number + 1
  RETURNING last_number`);

// Hands out the next number for "LST" or "FND". Call it inside the same transaction as the insert.
db.nextReference = (kind, date = new Date()) => {
  const year = date.getFullYear();
  const { last_number } = bumpCounter.get(kind, year);
  return `${kind}-${year}-${String(last_number).padStart(6, '0')}`;
};

// Databases made by an earlier version get the column, a unique index, and IDs for the
// reports they already contain (oldest first, so the numbers follow the order they were made).
[['lost_items', 'LST'], ['found_items', 'FND']].forEach(([table, kind]) => {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
  if (!columns.includes('reference_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN reference_id TEXT`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_reference ON ${table}(reference_id)`);

  const missing = db
    .prepare(`SELECT id, created_at FROM ${table} WHERE reference_id IS NULL ORDER BY created_at, id`)
    .all();
  const save = db.prepare(`UPDATE ${table} SET reference_id = ? WHERE id = ?`);

  db.transaction(() => {
    for (const row of missing) {
      const made = new Date(row.created_at);
      save.run(db.nextReference(kind, Number.isNaN(made.getTime()) ? new Date() : made), row.id);
    }
  })();
});

module.exports = db;
