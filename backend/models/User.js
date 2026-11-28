// models/User.js  |  everything the app does with the "users" table
const db = require('../config/db');

function fromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    lrn: row.lrn,
    password: row.password, // the hash; never send this to the browser
    role: row.role,
    createdAt: row.created_at
  };
}

const sql = {
  insert: db.prepare('INSERT INTO users (name, email, lrn, password, role) VALUES (?, ?, ?, ?, ?)'),
  byId: db.prepare('SELECT * FROM users WHERE id = ?'),
  byEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  byLrn: db.prepare('SELECT * FROM users WHERE lrn = ?'),
  update: db.prepare('UPDATE users SET name = ?, email = ?, lrn = ?, role = ? WHERE id = ?'),
  makeAdmin: db.prepare("UPDATE users SET role = 'admin', password = COALESCE(?, password) WHERE id = ?")
};

exports.create = ({ name, email, lrn, password, role }) => {
  const info = sql.insert.run(name, email, lrn || null, password, role);
  return fromRow(sql.byId.get(info.lastInsertRowid));
};

exports.findById = (id) => fromRow(sql.byId.get(id));
exports.findByEmail = (email) => fromRow(sql.byEmail.get(email));
exports.findByLrn = (lrn) => fromRow(sql.byLrn.get(lrn));

// Changes a person's details (name, email, LRN, role). The password is not touched.
exports.update = (id, { name, email, lrn, role }) => {
  sql.update.run(name, email, lrn || null, role, id);
  return exports.findById(id);
};

// Used by "npm run seed:admin". Pass null to keep the old password.
exports.makeAdmin = (id, passwordHash) => {
  sql.makeAdmin.run(passwordHash || null, id);
  return exports.findById(id);
};

// ---------- Admin tools: list people and remove an account ----------

const listStmt = db.prepare(`
  SELECT u.id, u.name, u.email, u.lrn, u.role, u.created_at,
         (SELECT COUNT(*) FROM lost_items  WHERE user_id = u.id) AS lost_count,
         (SELECT COUNT(*) FROM found_items WHERE user_id = u.id) AS found_count
  FROM users u
  ORDER BY u.created_at DESC, u.id DESC`);

const countAdminsStmt = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
const countLostStmt = db.prepare('SELECT COUNT(*) AS n FROM lost_items WHERE user_id = ?');
const countFoundStmt = db.prepare('SELECT COUNT(*) AS n FROM found_items WHERE user_id = ?');

exports.listWithCounts = () =>
  listStmt.all().map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    lrn: row.lrn,
    role: row.role,
    createdAt: row.created_at,
    lostCount: row.lost_count,
    foundCount: row.found_count
  }));

exports.countAdmins = () => countAdminsStmt.get().n;

exports.countReports = (id) => ({
  lost: countLostStmt.get(id).n,
  found: countFoundStmt.get(id).n
});

const releaseLostMatches = db.prepare(`
  UPDATE found_items SET status = 'pending', matched_with = NULL, match_score = NULL
  WHERE status = 'matched' AND user_id != @id
    AND matched_with IN (SELECT id FROM lost_items WHERE user_id = @id)`);

const releaseFoundMatches = db.prepare(`
  UPDATE lost_items SET status = 'pending'
  WHERE status = 'matched' AND user_id != @id
    AND id IN (SELECT matched_with FROM found_items
               WHERE user_id = @id AND status = 'matched' AND matched_with IS NOT NULL)`);

const photosStmt = db.prepare(`
  SELECT image FROM lost_items  WHERE user_id = ? AND image IS NOT NULL
  UNION ALL
  SELECT image FROM found_items WHERE user_id = ? AND image IS NOT NULL`);

const deleteStmt = db.prepare('DELETE FROM users WHERE id = ?');

// Deletes an account together with everything they reported. All or nothing.
// Anyone else's report that was matched with it goes back to "pending"
// so it can be matched again instead of getting stuck.
// Returns { removedLost, removedFound, photos: [file names] } or null if there is no such user.
exports.remove = db.transaction((id) => {
  if (!exports.findById(id)) return null;

  const counts = exports.countReports(id);
  const photos = photosStmt.all(id, id).map((row) => row.image);

  releaseLostMatches.run({ id });
  releaseFoundMatches.run({ id });
  deleteStmt.run(id); // their lost and found items are removed by the database (ON DELETE CASCADE)

  return { removedLost: counts.lost, removedFound: counts.found, photos };
});
