// utils/claimRules.js  |  rules for the Claim Verification Question
const bcrypt = require('bcrypt');

const QUESTION_MIN = 10;
const QUESTION_MAX = 200;
const ANSWER_MAX = 100;
const MANUAL_REASON_MIN = 15;               // Manual Verification: why the finder cannot answer
const MANUAL_REASON_MAX = 600;
const MANUAL_EVIDENCE_MAX = 1000;          // optional extra information / evidence
const MAX_WRONG = 3;                       // wrong answers allowed ...
const WINDOW_MS = 24 * 60 * 60 * 1000;     // ... per 24 hours, per person, per lost report

// "Hello  Kitty!" and "hello kitty" count as the same answer:
// lower case, no accents, and only letters and numbers are kept.
function normalizeAnswer(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

async function hashAnswer(answer) {
  return bcrypt.hash(normalizeAnswer(answer), 10);
}

async function checkAnswer(answer, hash) {
  return bcrypt.compare(normalizeAnswer(answer), hash);
}

module.exports = {
  QUESTION_MIN,
  QUESTION_MAX,
  ANSWER_MAX,
  MANUAL_REASON_MIN,
  MANUAL_REASON_MAX,
  MANUAL_EVIDENCE_MAX,
  MAX_WRONG,
  WINDOW_MS,
  normalizeAnswer,
  hashAnswer,
  checkAnswer
};
