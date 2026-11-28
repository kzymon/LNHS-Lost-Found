// models/FoundItem.js  |  everything the app does with the "found_items" table
const db = require('../config/db');
const LostItem = require('./LostItem');

function fromRow(row) {
  return {
    id: row.id,
    referenceId: row.reference_id,
    userId: row.user_id,
    category: row.category,
    description: row.description,
    keywords: JSON.parse(row.keywords || '[]'),
    dateFound: row.date_found,
    location: row.location,
    image: row.image,
    matchedWith: row.matched_with, // id of the lost item, or null
    matchScore: row.match_score,
    status: row.status,
    returnedAt: row.returned_at,
    createdAt: row.created_at,
    claimVerifiedAt: row.claim_verified_at || null,
    claimVerified: !!row.claim_verified_at,
    // true when the finder asked for Manual Verification (the text itself is only sent to the admin)
    manualRequested: !!row.manual_requested_at,
    manualRequestedAt: row.manual_requested_at || null,
    // true when the matched lost report has a Claim Verification Question (only filled by findByUser)
    claimRequired: !!row.claim_required
  };
}

// A found item + the person who found it + its matched lost item + that item's owner.
const MATCH_SELECT = `
  SELECT f.*,
         fu.name AS finder_name, fu.email AS finder_email,
         l.id AS l_id, l.reference_id AS l_reference_id, l.user_id AS l_user_id, l.item_name AS l_item_name,
         l.category AS l_category, l.description AS l_description,
         l.keywords AS l_keywords, l.date_lost AS l_date_lost,
         l.location AS l_location, l.image AS l_image,
         l.status AS l_status, l.created_at AS l_created_at,
         l.verification_question AS l_verification_question,
         (l.verification_answer IS NOT NULL) AS l_has_verification,
         lu.name AS owner_name, lu.email AS owner_email
  FROM found_items f
  JOIN users fu ON fu.id = f.user_id
  LEFT JOIN lost_items l ON l.id = f.matched_with
  LEFT JOIN users lu ON lu.id = l.user_id`;

function matchFromRow(row) {
  return {
    ...fromRow(row),
    user: { id: row.user_id, name: row.finder_name, email: row.finder_email },
    // admin only: what the finder wrote when they could not answer the question
    manualRequest: row.manual_requested_at
      ? {
          requestedAt: row.manual_requested_at,
          reason: row.manual_request_reason || '',
          evidence: row.manual_request_evidence || ''
        }
      : null,
    matchedWith: row.l_id
      ? {
          ...LostItem.fromRow(row, 'l_'),
          user: { id: row.l_user_id, name: row.owner_name, email: row.owner_email }
        }
      : null
  };
}

const sql = {
  insert: db.prepare(`
    INSERT INTO found_items (reference_id, user_id, category, description, keywords, date_found, location, image)
    VALUES (@referenceId, @userId, @category, @description, @keywords, @dateFound, @location, @image)`),
  byId: db.prepare('SELECT * FROM found_items WHERE id = ?'),
  byUser: db.prepare(`
    SELECT f.*, (l.verification_answer IS NOT NULL) AS claim_required
    FROM found_items f LEFT JOIN lost_items l ON l.id = f.matched_with
    WHERE f.user_id = ? ORDER BY f.created_at DESC, f.id DESC`),
  claimContext: db.prepare(`
    SELECT f.id, f.user_id, f.status, f.matched_with, f.reference_id, f.claim_verified_at,
           f.manual_requested_at, f.manual_request_reason, f.manual_request_evidence,
           l.verification_question AS question, l.verification_answer AS answer_hash
    FROM found_items f LEFT JOIN lost_items l ON l.id = f.matched_with
    WHERE f.id = ?`),
  markVerified: db.prepare(`
    UPDATE found_items SET claim_verified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND status = 'matched' AND matched_with IS NOT NULL AND claim_verified_at IS NULL`),
  markManual: db.prepare(`
    UPDATE found_items
    SET manual_requested_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
        manual_request_reason = ?, manual_request_evidence = ?
    WHERE id = ? AND status = 'matched' AND matched_with IS NOT NULL
      AND claim_verified_at IS NULL AND manual_requested_at IS NULL`),
  pendingByCategory: db.prepare(
    "SELECT * FROM found_items WHERE category = ? AND status = 'pending' AND matched_with IS NULL"
  ),
  claim: db.prepare(`
    UPDATE found_items SET matched_with = ?, match_score = ?, status = 'matched'
    WHERE id = ? AND status = 'pending' AND matched_with IS NULL`),
  matched: db.prepare(
    `${MATCH_SELECT}
     WHERE f.status = 'matched' AND f.matched_with IS NOT NULL
     ORDER BY f.created_at DESC, f.id DESC`
  ),
  imageOfPending: db.prepare(
    "SELECT image FROM found_items WHERE id = ? AND status = 'pending' AND matched_with IS NULL"
  ),
  deletePending: db.prepare(
    "DELETE FROM found_items WHERE id = ? AND status = 'pending' AND matched_with IS NULL"
  ),
  deleteMatched: db.prepare("DELETE FROM found_items WHERE id = ? AND status = 'matched'"),
  unlinkLost: db.prepare(
    "UPDATE lost_items SET status = 'pending' WHERE id = ? AND status = 'matched'"
  ),
  matchById: db.prepare(`${MATCH_SELECT} WHERE f.id = ?`),
  markReturned: db.prepare(`
    UPDATE found_items SET status = 'returned', returned_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND status = 'matched' AND matched_with IS NOT NULL
      AND (claim_verified_at IS NOT NULL
           OR manual_requested_at IS NOT NULL
           OR (SELECT verification_answer FROM lost_items WHERE id = found_items.matched_with) IS NULL)`),
  markLostReturned: db.prepare(
    "UPDATE lost_items SET status = 'returned' WHERE id = (SELECT matched_with FROM found_items WHERE id = ?)"
  ),
  unmatchedWithUser: db.prepare(`
    SELECT f.*, u.name AS user_name, u.email AS user_email
    FROM found_items f JOIN users u ON u.id = f.user_id
    WHERE f.status = 'pending' AND f.matched_with IS NULL
    ORDER BY f.created_at DESC, f.id DESC`)
};

// Saves a new report together with its Reference ID (FND-2026-000001), all or nothing.
exports.create = db.transaction((data) => {
  const info = sql.insert.run({
    referenceId: db.nextReference('FND'),
    userId: data.userId,
    category: data.category,
    description: data.description || '',
    keywords: JSON.stringify(data.keywords || []),
    dateFound: data.dateFound,
    location: data.location,
    image: data.image || null
  });
  return exports.findById(info.lastInsertRowid);
});

exports.findById = (id) => {
  const row = sql.byId.get(id);
  return row ? fromRow(row) : null;
};

exports.findByUser = (userId) => sql.byUser.all(userId).map(fromRow);

exports.findPendingByCategory = (category) => sql.pendingByCategory.all(category).map(fromRow);

// Links this found item to a lost item. Returns false if it was already taken.
exports.claim = (foundId, lostId, score) => sql.claim.run(lostId, score, foundId).changes === 1;

// Server-side only (it contains the answer hash, so it is never sent to the browser as it is):
// the found report, its matched lost report's question and answer hash.
exports.findClaimContext = (id) => sql.claimContext.get(id) || null;

// The finder answered correctly. Returns false if it was already done or the match is gone.
exports.markClaimVerified = (id) => sql.markVerified.run(id).changes === 1;

// The finder cannot answer the question and asks the admin to check by hand.
// Nothing is approved by this: it only lets the admin see the explanation and decide.
// Returns false if it was already requested, already verified, or the match is gone.
exports.markManualRequested = (id, reason, evidence) => sql.markManual.run(reason, evidence || null, id).changes === 1;

// Admin panel: matched pairs waiting for approval.
exports.findMatchedWithDetails = () => sql.matched.all().map(matchFromRow);

// Admin panel: found items nobody has claimed yet.
exports.findUnmatchedWithUser = () =>
  sql.unmatchedWithUser.all().map((row) => ({
    ...fromRow(row),
    user: { id: row.user_id, name: row.user_name, email: row.user_email }
  }));

// Marks the found item AND its lost item as returned (all or nothing).
// Returns { found, lost } or null when there was nothing to approve.
exports.approveReturn = db.transaction((foundId) => {
  if (sql.markReturned.run(foundId).changes !== 1) return null;
  sql.markLostReturned.run(foundId);
  const found = matchFromRow(sql.matchById.get(foundId));
  return { found, lost: found.matchedWith };
});

// Deletes a found report that is still waiting. Returns { image } or null.
exports.removePending = db.transaction((id) => {
  const row = sql.imageOfPending.get(id);
  if (!row) return null;
  sql.deletePending.run(id);
  return { image: row.image };
});

// The admin says "this is not a real match" (or the found report looks false):
//  - the FOUND report is deleted,
//  - the LOST report goes back to "pending" (Unmatched list) to wait for another match.
// Returns { found, lost, image } as they were (image = the deleted photo's file name), or null.
exports.declineMatch = db.transaction((foundId) => {
  const before = sql.matchById.get(foundId);
  if (!before || before.status !== 'matched' || !before.matched_with) return null;

  const details = matchFromRow(before);
  sql.unlinkLost.run(before.matched_with);
  sql.deleteMatched.run(foundId);
  return { found: details, lost: details.matchedWith, image: before.image };
});
