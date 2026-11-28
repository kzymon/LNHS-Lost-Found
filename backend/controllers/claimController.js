// controllers/claimController.js  |  Claim Verification Question (the finder's side)
//
// How it fits the existing flow:
//   1. Someone reports a FOUND item and it is matched with a LOST report.
//   2. The finder opens My Reports and presses "Claim". The question the owner wrote is shown.
//   3. A correct answer (checked here, against a bcrypt hash) lets the match go to the admin.
//   3b. If the finder cannot answer, they can ask for Manual Verification instead: they explain why and
//      add supporting information. This does NOT approve anything and the attempt limit is untouched.
//   4. The admin makes the final approve / decline decision.
const FoundItem = require('../models/FoundItem');
const ClaimAttempt = require('../models/ClaimAttempt');
const {
  checkAnswer, normalizeAnswer, ANSWER_MAX, MAX_WRONG,
  MANUAL_REASON_MIN, MANUAL_REASON_MAX, MANUAL_EVIDENCE_MAX
} = require('../utils/claimRules');
const { parseId, httpError } = require('../utils/normalize');

// Only the finder who made the report may touch its claim. Anyone else gets "not found",
// so nobody can find out which reports exist or which have a question.
function loadClaim(req) {
  const foundId = parseId(req.params.id);
  if (!foundId) throw httpError(400, 'Invalid ID');

  const context = FoundItem.findClaimContext(foundId);
  if (!context || context.user_id !== req.user.id) throw httpError(404, 'Report not found');
  if (context.status !== 'matched' || !context.matched_with) {
    throw httpError(409, 'This report is not matched with a lost report yet');
  }
  return context;
}

function describe(context) {
  const required = !!context.answer_hash;
  const attempts = required ? ClaimAttempt.status(context.matched_with, context.user_id) : null;
  return {
    referenceId: context.reference_id,
    required,
    verified: !!context.claim_verified_at,
    question: required ? context.question : null, // the question only. The answer is never sent.
    maxAttempts: MAX_WRONG,
    attemptsLeft: attempts ? attempts.left : null,
    locked: attempts ? attempts.locked : false,
    lockedUntil: attempts ? attempts.lockedUntil : null,
    // the finder's own Manual Verification request (null = none yet); only this finder can read it
    manual: context.manual_requested_at
      ? {
          requested: true,
          requestedAt: context.manual_requested_at,
          reason: context.manual_request_reason || '',
          evidence: context.manual_request_evidence || ''
        }
      : null,
    manualLimits: { reasonMin: MANUAL_REASON_MIN, reasonMax: MANUAL_REASON_MAX, evidenceMax: MANUAL_EVIDENCE_MAX }
  };
}

// Free text from the form: trimmed, no control characters, line breaks kept.
function cleanText(value) {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n/g, '\n').trim();
}

// GET /api/found/:id/claim  |  the owner's question for the finder of a matched item
exports.getClaim = async (req, res) => {
  res.json(describe(loadClaim(req)));
};

// POST /api/found/:id/claim  |  body: { answer }
exports.submitClaim = async (req, res) => {
  const context = loadClaim(req);

  // Older lost reports have no question: nothing to verify, the admin handles them as before.
  if (!context.answer_hash) {
    return res.json({ ...describe(context), message: 'No verification question is needed for this report.' });
  }
  if (context.claim_verified_at) {
    return res.json({ ...describe(context), message: 'You already passed the verification.' });
  }

  const raw = typeof req.body.answer === 'string' ? req.body.answer.trim() : '';
  if (!raw) throw httpError(400, 'Please type your answer');
  if (raw.length > ANSWER_MAX || !normalizeAnswer(raw)) throw httpError(400, 'Please type a valid answer');

  const before = ClaimAttempt.status(context.matched_with, context.user_id);
  if (before.locked) {
    return res.status(429).json({
      ...describe(context),
      message: 'Too many wrong answers. This claim is locked for now. Please try again later.'
    });
  }

  const attemptId = ClaimAttempt.reserve(context.matched_with, context.user_id, context.id);
  const correct = await checkAnswer(raw, context.answer_hash);

  if (correct) {
    ClaimAttempt.markSuccess(attemptId);
    FoundItem.markClaimVerified(context.id);
    const fresh = FoundItem.findClaimContext(context.id);
    return res.json({
      ...describe(fresh),
      message: 'Verified! Your claim was sent to the admin for the final review.'
    });
  }

  const after = describe(context);
  res.status(after.locked ? 429 : 400).json({
    ...after,
    message: after.locked
      ? 'That answer is not correct. You have used all your attempts, so this claim is locked for 24 hours.'
      : `That answer is not correct. You have ${after.attemptsLeft} attempt${after.attemptsLeft === 1 ? '' : 's'} left.`
  });
};

// POST /api/found/:id/claim/manual  |  body: { reason, evidence? }
// "Request Manual Verification": the finder cannot answer the owner's question.
//  - It never approves the claim. The admin reads the explanation and decides.
//  - It does not use up (or reset) any answer attempts, and it works even when the claim is locked.
exports.requestManual = async (req, res) => {
  const context = loadClaim(req);

  if (!context.answer_hash) {
    throw httpError(409, 'No verification question is needed for this report, so there is nothing to verify by hand.');
  }
  if (context.claim_verified_at) throw httpError(409, 'You already passed the verification.');
  if (context.manual_requested_at) {
    throw httpError(409, 'You already requested Manual Verification. The admin will review it.');
  }

  const { reason, evidence } = req.body || {};
  if (typeof reason !== 'string' || (evidence !== undefined && evidence !== null && typeof evidence !== 'string')) {
    throw httpError(400, 'Please write your explanation as text');
  }

  const cleanReason = cleanText(reason);
  const cleanEvidence = cleanText(evidence || '');
  if (!cleanReason) throw httpError(400, 'Please explain why you cannot answer the question');
  if (cleanReason.length < MANUAL_REASON_MIN) {
    throw httpError(400, `Your explanation is too short (at least ${MANUAL_REASON_MIN} characters)`);
  }
  if (cleanReason.length > MANUAL_REASON_MAX) {
    throw httpError(400, `Your explanation is too long (maximum ${MANUAL_REASON_MAX} characters)`);
  }
  if (cleanEvidence.length > MANUAL_EVIDENCE_MAX) {
    throw httpError(400, `The additional information is too long (maximum ${MANUAL_EVIDENCE_MAX} characters)`);
  }

  if (!FoundItem.markManualRequested(context.id, cleanReason, cleanEvidence)) {
    throw httpError(409, 'This request could not be saved. Please refresh the page and try again.');
  }

  res.json({
    ...describe(FoundItem.findClaimContext(context.id)),
    message: 'Your Manual Verification request was sent to the admin. It is not approved automatically.'
  });
};
