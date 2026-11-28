// models/LostItem.js  |  everything the app does with the "lost_items" table
const db = require('../config/db');

// Turns a database row into the object the rest of the app (and the website) uses.
// "prefix" is for joined queries where the columns are renamed (l_id, l_user_id, ...).
function hasVerification(row, prefix) {
  const flag = row[prefix + 'has_verification'];
  return flag !== undefined ? !!flag : !!row[prefix + 'verification_answer'];
}

function fromRow(row, prefix = '') {
  const get = (name) => row[prefix + name];
  return {
    id: get('id'),
    referenceId: get('reference_id'),
    userId: get('user_id'),
    itemName: get('item_name'),
    category: get('category'),
    description: get('description'),
    keywords: JSON.parse(get('keywords') || '[]'),
    dateLost: get('date_lost'),
    location: get('location'),
    image: get('image'),
    status: get('status'),
    createdAt: get('created_at'),
    // The question may be shown. The answer (a hash) is never copied into this object.
    verificationQuestion: get('verification_question') || null,
    hasVerification: hasVerification(row, prefix)
  };
}

const sql = {
  insert: db.prepare(`
    INSERT INTO lost_items (reference_id, user_id, item_name, category, description, keywords, date_lost, location, image,
                            verification_question, verification_answer)
    VALUES (@referenceId, @userId, @itemName, @category, @description, @keywords, @dateLost, @location, @image,
            @verificationQuestion, @verificationAnswer)`),
  byId: db.prepare('SELECT * FROM lost_items WHERE id = ?'),
  byUser: db.prepare('SELECT * FROM lost_items WHERE user_id = ? ORDER BY created_at DESC, id DESC'),
  pendingByCategory: db.prepare("SELECT * FROM lost_items WHERE category = ? AND status = 'pending'"),
  imageOfPending: db.prepare("SELECT image FROM lost_items WHERE id = ? AND status = 'pending'"),
  deletePending: db.prepare("DELETE FROM lost_items WHERE id = ? AND status = 'pending'"),
  claim: db.prepare("UPDATE lost_items SET status = 'matched' WHERE id = ? AND status = 'pending'"),
  pendingWithUser: db.prepare(`
    SELECT l.*, u.name AS user_name, u.email AS user_email
    FROM lost_items l JOIN users u ON u.id = l.user_id
    WHERE l.status = 'pending'
    ORDER BY l.created_at DESC, l.id DESC`)
};

exports.fromRow = fromRow;

// Saves a new report together with its Reference ID (LST-2026-000001), all or nothing.
exports.create = db.transaction((data) => {
  const info = sql.insert.run({
    referenceId: db.nextReference('LST'),
    userId: data.userId,
    itemName: data.itemName,
    category: data.category,
    description: data.description || '',
    keywords: JSON.stringify(data.keywords || []),
    dateLost: data.dateLost,
    location: data.location,
    image: data.image || null,
    verificationQuestion: data.verificationQuestion || null,
    verificationAnswer: data.verificationAnswerHash || null // a bcrypt hash, never the plain answer
  });
  return exports.findById(info.lastInsertRowid);
});

exports.findById = (id) => {
  const row = sql.byId.get(id);
  return row ? fromRow(row) : null;
};

exports.findByUser = (userId) => sql.byUser.all(userId).map((row) => fromRow(row));

exports.findPendingByCategory = (category) =>
  sql.pendingByCategory.all(category).map((row) => fromRow(row));

// Marks a pending item as matched. Returns false if someone else got there first.
exports.claim = (id) => sql.claim.run(id).changes === 1;

// For the admin panel: waiting lost items together with who reported them.
exports.findPendingWithUser = () =>
  sql.pendingWithUser.all().map((row) => ({
    ...fromRow(row),
    user: { id: row.user_id, name: row.user_name, email: row.user_email }
  }));

// Deletes a report that is still waiting (not matched, not returned).
// Returns { image } (the photo file name, or null) or null if there was nothing to delete.
exports.removePending = db.transaction((id) => {
  const row = sql.imageOfPending.get(id);
  if (!row) return null;
  sql.deletePending.run(id);
  return { image: row.image };
});
