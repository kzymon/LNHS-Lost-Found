// scripts/createAdmin.js  |  creates (or promotes) the admin account
// Usage:  npm run seed:admin
// Reads ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD from .env
require('dotenv').config();
const bcrypt = require('bcrypt');
const User = require('../models/User');

async function main() {
  const name = (process.env.ADMIN_NAME || 'Administrator').trim();
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';

  if (!email) throw new Error('ADMIN_EMAIL is missing in .env');

  const existing = User.findByEmail(email);
  if (existing) {
    const hash = password ? await bcrypt.hash(password, 10) : null;
    User.makeAdmin(existing.id, hash);
    console.log(`✅ ${email} is now an admin${password ? ' (password updated)' : ''}`);
  } else {
    if (password.length < 6) throw new Error('ADMIN_PASSWORD must be at least 6 characters');
    User.create({ name, email, password: await bcrypt.hash(password, 10), role: 'admin' });
    console.log(`✅ Admin created: ${email}`);
  }
}

main().catch((error) => {
  console.error('❌', error.message);
  process.exitCode = 1;
});
