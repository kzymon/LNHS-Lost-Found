// models/ClaimAttempt.js  |  the attempt limit for Claim Verification answers
const db = require('../config/db');
const { MAX_WRONG, WINDOW_MS } = require('../utils/claimRules');

const sql = {
  reserve: db.prepare('INSERT INTO claim_attempts (lost_id, user_id, found_id, success) VALUES (?, ?, ?, 0)'),
  markSuccess: db.prepare('UPDATE claim_attempts SET success = 1 WHERE id = ?'),
  recentWrong: db.prepare(`
    SELECT created_at FROM claim_attempts
    WHERE lost_id = ? AND user_id = ? AND success = 0 AND created_at > ?
    ORDER BY created_at DESC, id DESC`)
};

// { used, left, locked, lockedUntil } for one person and one lost report
exports.status = (lostId, userId) => {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const times = sql.recentWrong.all(lostId, userId, since).map((row) => row.created_at);
  const locked = times.length >= MAX_WRONG;
  return {
    used: times.length,
    left: Math.max(0, MAX_WRONG - times.length),
    locked,
    lockedUntil: locked ? new Date(new Date(times[MAX_WRONG - 1]).getTime() + WINDOW_MS).toISOString() : null
  };
};

// Every try is written down BEFORE the answer is checked, so two quick tries at the
// same moment cannot both slip through. A correct answer turns its row into a success.
exports.reserve = (lostId, userId, foundId) => Number(sql.reserve.run(lostId, userId, foundId).lastInsertRowid);
exports.markSuccess = (id) => sql.markSuccess.run(id);
