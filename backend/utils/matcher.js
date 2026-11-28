// utils/matcher.js  |  auto-matching between lost and found items
const db = require('../config/db');
const LostItem = require('../models/LostItem');
const FoundItem = require('../models/FoundItem');
const analyzeMatch = require('./matchHelper').analyze;

// The score needed (together with real evidence, see matchHelper.js) to link two reports.
function threshold() {
  const value = Number(process.env.MATCH_THRESHOLD);
  return Number.isFinite(value) && value > 0 ? value : 60;
}

// Picks the best candidate. A report with real evidence always beats one without,
// then the higher score wins.
function pickBest(items, analyzeFor) {
  let best = null;
  for (const item of items) {
    const result = analyzeFor(item);
    const better =
      !best ||
      (result.matchable && !best.result.matchable) ||
      (result.matchable === best.result.matchable && result.score > best.result.score);
    if (better) best = { item, result };
  }
  return best;
}

function qualifies(best) {
  return !!best && best.result.matchable && best.result.score >= threshold();
}

// Both items are updated together, so a half-finished match can never be saved.
const link = db.transaction((lostId, foundId, score) => {
  if (!LostItem.claim(lostId)) return false;
  if (!FoundItem.claim(foundId, lostId, score)) {
    throw new Error('rollback'); // undo the lost-item claim
  }
  return true;
});

function tryLink(lostId, foundId, score) {
  try {
    return link(lostId, foundId, score);
  } catch (error) {
    if (error.message === 'rollback') return false;
    throw error;
  }
}

// A new FOUND item arrives -> look for the best waiting LOST item.
function matchNewFoundItem(found) {
  const best = pickBest(LostItem.findPendingByCategory(found.category), (lost) => analyzeMatch(lost, found));
  if (!best) return { matched: false, score: 0 };
  if (!qualifies(best)) return { matched: false, score: best.result.score };

  return { matched: tryLink(best.item.id, found.id, best.result.score), score: best.result.score };
}

// A new LOST item arrives -> look for the best waiting FOUND item.
function matchNewLostItem(lost) {
  const best = pickBest(FoundItem.findPendingByCategory(lost.category), (found) => analyzeMatch(lost, found));
  if (!best) return { matched: false, score: 0 };
  if (!qualifies(best)) return { matched: false, score: best.result.score };

  return { matched: tryLink(lost.id, best.item.id, best.result.score), score: best.result.score };
}

module.exports = { matchNewFoundItem, matchNewLostItem, qualifies, threshold };
