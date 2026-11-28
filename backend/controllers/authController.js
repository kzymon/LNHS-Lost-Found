// controllers/authController.js
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { clean, httpError } = require('../utils/normalize');
const { cleanProfile } = require('../utils/userRules');

// Used to keep login timing the same when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

exports.registerUser = async (req, res) => {
  const { name, email, role, lrn } = cleanProfile(req.body);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (password.length < 6) throw httpError(400, 'Password must be at least 6 characters');

  if (User.findByEmail(email)) {
    throw httpError(409, 'An account with this email already exists');
  }
  if (lrn && User.findByLrn(lrn)) {
    throw httpError(409, 'This LRN / ID number is already registered');
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  User.create({ name, email, lrn, password: hashedPassword, role });

  res.status(201).json({ message: 'Account created successfully' });
};

exports.loginUser = async (req, res) => {
  const email = clean(req.body.email).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!email || !password) throw httpError(400, 'Please enter your email and password');

  const user = User.findByEmail(email);
  const isMatch = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);

  // Same message for "no such email" and "wrong password" so nobody can probe for accounts.
  if (!user || !isMatch) throw httpError(401, 'Incorrect email or password');

  const token = jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: '1d'
  });

  res.json({ message: 'Login successful', token, user: publicUser(user) });
};

// The logged-in user's own details (handy for checking a saved token)
exports.getMe = async (req, res) => {
  const user = User.findById(req.user.id);
  if (!user) throw httpError(404, 'Account not found');
  res.json({ user: publicUser(user) });
};
