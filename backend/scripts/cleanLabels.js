// scripts/cleanLabels.js  |  removes a pasted-in "Text:" label from reports that are already saved
//
//   node scripts/cleanLabels.js --dry-run    shows what would change, changes nothing
//   node scripts/cleanLabels.js              cleans the item names and descriptions
//
// "Text: Black wallet"  ->  "Black wallet".   Nothing else is touched and nothing is deleted.
require('dotenv').config();
const db = require('../config/db');
const { stripLabel } = require('../utils/normalize');

const dryRun = process.argv.includes('--dry-run');
let changed = 0;

function clean(table, column, idColumn = 'id') {
  const rows = db.prepare(`SELECT ${idColumn} AS id, reference_id, ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL`).all();
  const update = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${idColumn} = ?`);

  for (const row of rows) {
    const fixed = stripLabel(row.value);
    if (fixed === row.value) continue;
    changed += 1;
    console.log(`  ${row.reference_id || table + ' #' + row.id}  ${column}:  "${row.value.replace(/\s+/g, ' ').slice(0, 50)}"  ->  "${fixed.replace(/\s+/g, ' ').slice(0, 50)}"`);
    if (!dryRun) update.run(fixed, row.id);
  }
}

clean('lost_items', 'item_name');
clean('lost_items', 'description');
clean('found_items', 'description');

console.log('');
if (!changed) console.log('Nothing to clean. No report starts with a label like "Text:".');
else if (dryRun) console.log(`Dry run: ${changed} field(s) would be cleaned. Nothing was changed.`);
else console.log(`Done: ${changed} field(s) cleaned.`);
