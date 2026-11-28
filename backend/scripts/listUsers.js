// scripts/listUsers.js  |  npm run list-users   (shows everyone who registered)
require('dotenv').config();
const User = require('../models/User');

const users = User.listWithCounts();
if (!users.length) {
  console.log('No accounts yet.');
} else {
  console.table(
    users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      lrn: u.lrn || '',
      lost: u.lostCount,
      found: u.foundCount,
      registered: u.createdAt.slice(0, 10)
    }))
  );
}
