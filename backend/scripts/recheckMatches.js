// scripts/recheckMatches.js  |  re-checks the matches that are waiting for approval
//
//   node scripts/recheckMatches.js              checks them and fixes the false ones
//   node scripts/recheckMatches.js --dry-run    only shows what would change
//
// Matches made by the OLD rules (for example "Others" + dates one day apart) are undone:
// BOTH reports go back to "pending" (nothing is deleted). Good matches are left alone.
// Approved / returned items are never touched.
require('dotenv').config();
const db = require('../config/db');
const LostItem = require('../models/LostItem');
const analyzeMatch = require('../utils/matchHelper').analyze;
const { qualifies } = require('../utils/matcher');

const dryRun = process.argv.includes('--dry-run');

const waiting = db
  .prepare("SELECT * FROM found_items WHERE status = 'matched' AND matched_with IS NOT NULL ORDER BY id")
  .all();

const unlinkFound = db.prepare(
  "UPDATE found_items SET status = 'pending', matched_with = NULL, match_score = NULL WHERE id = ? AND status = 'matched'"
);
const unlinkLost = db.prepare("UPDATE lost_items SET status = 'pending' WHERE id = ? AND status = 'matched'");
const undo = db.transaction((foundId, lostId) => {
  unlinkFound.run(foundId);
  unlinkLost.run(lostId);
});

let undone = 0;
let kept = 0;

for (const row of waiting) {
  const lost = LostItem.findById(row.matched_with);
  const found = {
    category: row.category,
    description: row.description,
    keywords: JSON.parse(row.keywords || '[]'),
    location: row.location,
    dateFound: row.date_found
  };

  const label = `${lost ? lost.referenceId : '(lost report missing)'}  <->  ${row.reference_id}`;
  const result = lost ? analyzeMatch(lost, found) : null;

  if (result && qualifies({ result })) {
    kept += 1;
    console.log(`  keep   ${label}   (score ${result.score}, shared words: ${result.sharedWords.join(', ')})`);
    continue;
  }

  undone += 1;
  const why = !lost
    ? 'the lost report no longer exists'
    : !result.sameCategory
    ? 'different category'
    : result.foundBeforeLost
    ? 'found more than 5 days before it was lost'
    : result.sharedWords.length === 0
    ? 'no shared words'
    : `score ${result.score} is below the threshold`;
  console.log(`  UNDO   ${label}   (${why})`);

  if (!dryRun && lost) undo(row.id, lost.id);
  if (!dryRun && !lost) unlinkFound.run(row.id);
}

console.log('');
if (!waiting.length) console.log('No matches are waiting for approval. Nothing to check.');
else if (dryRun) console.log(`Dry run: ${undone} would be undone, ${kept} kept. Nothing was changed.`);
else console.log(`Done: ${undone} false match(es) undone (both reports are pending again), ${kept} kept.`);
