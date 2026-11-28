// controllers/adminController.js
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const LostItem = require('../models/LostItem');
const FoundItem = require('../models/FoundItem');
const { sendReturnedEmail } = require('../utils/mailer');
const { removeStoredFiles } = require('../middleware/upload');
const { parseId, httpError } = require('../utils/normalize');
const { cleanProfile } = require('../utils/userRules');
const throttle = require('../utils/throttle');
const analyzeMatch = require('../utils/matchHelper').analyze;
const ClaimAttempt = require('../models/ClaimAttempt');

// What the admin sees about the Claim Verification Question of one match.
// The question is shown; the answer is never available (only its hash is stored).
// "manual" = the finder could not answer and asked for Manual Verification (their explanation is shown).
function verificationInfo(found, manualRequest) {
  const lost = found.matchedWith;
  if (!lost || !lost.hasVerification) {
    return { required: false, status: 'not-required', question: null, verifiedAt: null };
  }
  const attempts = ClaimAttempt.status(lost.id, found.userId);
  let status = 'waiting';
  if (found.claimVerified) status = 'passed';
  else if (manualRequest) status = 'manual';
  else if (attempts.locked) status = 'locked';
  return {
    required: true,
    status,
    question: lost.verificationQuestion,
    verifiedAt: found.claimVerifiedAt,
    failedAttempts: attempts.used,
    attemptsLeft: attempts.left,
    manual: manualRequest || null
  };
}

// GET /api/admin/matches  |  matched pairs waiting for the admin to approve
// Each entry is a found item; "matchedWith" is its lost item (with the student who lost it).
exports.getMatches = async (req, res) => {
  // "match" explains WHY the two reports were linked (shared words, place, dates),
  // using the same rules as the matcher, so the admin can judge it.
  const matches = FoundItem.findMatchedWithDetails().map(({ manualRequest, ...found }) => ({
    ...found,
    match: found.matchedWith ? analyzeMatch(found.matchedWith, found) : null,
    verification: verificationInfo(found, manualRequest)
  }));
  res.json(matches);
};

// GET /api/admin/unmatched  |  everything that still needs a human to look at it
exports.getUnmatchedItems = async (req, res) => {
  res.json({
    lost: LostItem.findPendingWithUser(),
    found: FoundItem.findUnmatchedWithUser()
  });
};

// PUT /api/admin/approve/:foundId  |  approve the match and mark both items as returned
exports.approveReturn = async (req, res) => {
  const foundId = parseId(req.params.foundId);
  if (!foundId) throw httpError(400, 'Invalid ID');

  // Only a found item that is currently "matched" can be approved, and only once.
  const result = FoundItem.approveReturn(foundId);
  if (!result) {
    // Not approved: either nothing is waiting, or the finder has not passed the question yet.
    const context = FoundItem.findClaimContext(foundId);
    if (context && context.status === 'matched' && context.answer_hash && !context.claim_verified_at && !context.manual_requested_at) {
      throw httpError(409, "The finder hasn't passed the Claim Verification Question (or requested Manual Verification) yet, so this can't be approved.");
    }
    throw httpError(404, 'No matched item is waiting for approval');
  }

  const { found, lost } = result;

  // The email is a bonus: if it fails, the return is still recorded.
  const mail =
    lost && lost.user
      ? await sendReturnedEmail({
          to: lost.user.email,
          studentName: lost.user.name,
          itemName: lost.itemName,
          referenceId: lost.referenceId
        })
      : { sent: false, reason: 'No student email on record.' };

  res.json({
    message: 'Item marked as returned',
    emailSent: mail.sent,
    emailNote: mail.sent ? null : mail.reason,
    returnedLost: lost ? lost.id : null,
    returnedFound: found.id
  });
};

// GET /api/admin/users  |  everyone who registered, with how many reports they made
exports.getUsers = async (req, res) => {
  res.json(User.listWithCounts());
};

// DELETE /api/admin/users/:id  |  remove an account and everything it reported
exports.deleteUser = async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw httpError(400, 'Invalid ID');
  if (id === req.user.id) throw httpError(400, "You can't delete your own account");

  const target = User.findById(id);
  if (!target) throw httpError(404, 'Account not found');
  if (target.role === 'admin') throw httpError(403, "Admin accounts can't be deleted here");

  const result = User.remove(id);
  await removeStoredFiles(result.photos);

  res.json({
    message: 'Account deleted',
    removedLost: result.removedLost,
    removedFound: result.removedFound
  });
};

// PUT /api/admin/users/:id  |  fix a typo in someone's name, email, LRN or role
// (the password is never changed here)
exports.updateUser = async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw httpError(400, 'Invalid ID');

  const target = User.findById(id);
  if (!target) throw httpError(404, 'Account not found');
  if (target.role === 'admin') throw httpError(403, "Admin accounts can't be edited here");

  const { name, email, role, lrn } = cleanProfile(req.body);

  const sameEmail = User.findByEmail(email);
  if (sameEmail && sameEmail.id !== id) {
    throw httpError(409, 'Another account already uses this email');
  }
  const sameLrn = lrn ? User.findByLrn(lrn) : null;
  if (sameLrn && sameLrn.id !== id) {
    throw httpError(409, 'Another account already uses this LRN / ID number');
  }

  const user = User.update(id, { name, email, lrn, role });

  res.json({
    message: 'Account updated',
    user: { id: user.id, name: user.name, email: user.email, lrn: user.lrn, role: user.role, createdAt: user.createdAt }
  });
};

// PUT /api/admin/decline/:foundId  |  "this match is wrong or the found report looks false"
// The found report is deleted (with its photo). The lost report goes back to the
// Unmatched list and waits for another match.
exports.declineMatch = async (req, res) => {
  const foundId = parseId(req.params.foundId);
  if (!foundId) throw httpError(400, 'Invalid ID');

  const result = FoundItem.declineMatch(foundId);
  if (!result) throw httpError(404, 'No matched item is waiting for approval');

  await removeStoredFiles(result.image ? [result.image] : []);

  res.json({
    message: 'Match declined. The found report was deleted and the lost report is waiting for another match.',
    lostId: result.lost ? result.lost.id : null,
    foundId: result.found.id
  });
};

// DELETE /api/admin/unmatched/:type/:id  |  remove a false report that is still unmatched
// type is "lost" or "found". Matched or returned reports can't be deleted this way
// (decline the match first).
exports.deleteUnmatchedItem = async (req, res) => {
  const type = req.params.type;
  const id = parseId(req.params.id);
  if (type !== 'lost' && type !== 'found') throw httpError(400, 'Invalid report type');
  if (!id) throw httpError(400, 'Invalid ID');

  const result = type === 'lost' ? LostItem.removePending(id) : FoundItem.removePending(id);
  if (!result) throw httpError(404, 'That report is no longer waiting for review');

  await removeStoredFiles(result.image ? [result.image] : []);
  res.json({ message: 'Report deleted' });
};

// PUT /api/admin/users/:id/password  |  set a new password for an account
// The admin must type their OWN password to confirm (body: newPassword, confirmPassword, adminPassword).
// Works for students/teachers/staff, and for the admin's own account (then adminPassword = current password).
exports.changePassword = async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw httpError(400, 'Invalid ID');

  const adminId = req.user.id;
  const lockKey = `password:${adminId}`;
  if (throttle.isLocked(lockKey)) {
    throw httpError(429, 'Too many wrong passwords. Please wait 15 minutes and try again.');
  }

  const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';
  const confirmPassword = req.body.confirmPassword;
  const adminPassword = typeof req.body.adminPassword === 'string' ? req.body.adminPassword : '';

  if (newPassword.length < 6) throw httpError(400, 'The new password must be at least 6 characters');
  if (newPassword.length > 72) throw httpError(400, 'The new password is too long (72 characters at most)');
  if (typeof confirmPassword === 'string' && confirmPassword !== newPassword) {
    throw httpError(400, 'The new passwords do not match');
  }
  if (!adminPassword) throw httpError(400, 'Please enter your password to confirm');

  const target = User.findById(id);
  if (!target) throw httpError(404, 'Account not found');
  if (target.role === 'admin' && target.id !== adminId) {
    throw httpError(403, "Another admin's password can't be changed here");
  }

  // Confirm that it really is the admin typing (not just someone at an unlocked computer).
  const admin = User.findById(adminId);
  const confirmed = await bcrypt.compare(adminPassword, admin.password);
  if (!confirmed) {
    throttle.recordFailure(lockKey);
    throw httpError(403, 'Your password is incorrect');
  }
  throttle.reset(lockKey);

  const updated = User.setPassword(id, await bcrypt.hash(newPassword, 10));

  const reply = { message: 'Password changed' };
  if (id === adminId) {
    // Changing your own password ends your old session, so hand back a fresh one.
    reply.token = jwt.sign(
      { id: updated.id, role: updated.role, v: updated.tokenVersion },
      process.env.JWT_SECRET,
      { expiresIn: '1d' }
    );
  }
  res.json(reply);
};
