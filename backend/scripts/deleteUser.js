// scripts/deleteUser.js  |  delete an account and everything it reported
//
//   npm run delete-user someone@email.com
//   npm run delete-user someone@email.com -- --yes      (skip the question)
//   npm run delete-user admin@email.com -- --force      (allow deleting an admin)
require('dotenv').config();
const readline = require('readline');
const User = require('../models/User');
const { removeStoredFiles } = require('../middleware/upload');

const args = process.argv.slice(2);
const email = (args.find((arg) => !arg.startsWith('--')) || '').trim().toLowerCase();
const yes = args.includes('--yes');
const force = args.includes('--force');

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer); }));
}

async function main() {
  if (!email) {
    throw new Error('Tell me which account.  Example:  npm run delete-user someone@email.com');
  }

  const user = User.findByEmail(email);
  if (!user) throw new Error(`No account with the email ${email}  (see them all with: npm run list-users)`);

  if (user.role === 'admin') {
    if (!force) throw new Error('That is an admin account. Add --force if you really mean it.');
    if (User.countAdmins() <= 1) throw new Error('That is the last admin. Create another admin first.');
  }

  const reports = User.countReports(user.id);
  console.log(`\n${user.name} <${user.email}> (${user.role})`);
  console.log(`This will also delete ${reports.lost} lost and ${reports.found} found report(s) and their photos.`);

  if (!yes) {
    if (!process.stdin.isTTY) throw new Error('Add --yes to confirm when not typing in a terminal.');
    const answer = (await ask('Type "yes" to delete this account: ')).trim().toLowerCase();
    if (answer !== 'yes') {
      console.log('Cancelled. Nothing was deleted.');
      return;
    }
  }

  const result = User.remove(user.id);
  await removeStoredFiles(result.photos);
  console.log(`✅ Deleted ${user.email}  (${result.removedLost} lost, ${result.removedFound} found report(s) removed)`);
}

main().catch((error) => {
  console.error('❌', error.message);
  process.exitCode = 1;
});
