// utils/userRules.js  |  the rules for a person's details (used by sign-up AND admin editing)
const { clean, httpError } = require('./normalize');

// People can sign up as these roles. Admins are created with:  npm run seed:admin
const SELF_REGISTER_ROLES = ['student', 'teacher', 'staff'];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LRN_PATTERN = /^\d{12}$/; // a DepEd LRN has 12 digits

// Checks name / email / role / LRN and returns them cleaned up.
// Throws a friendly 400 error for the first problem it finds.
function cleanProfile(input) {
  const name = clean(input.name || input.fullName);
  const email = clean(input.email).toLowerCase();
  const role = clean(input.role).toLowerCase() || 'student';
  const lrn = clean(input.lrn || input.prn);

  if (name.length < 2) throw httpError(400, 'Please enter a full name');
  if (name.length > 100) throw httpError(400, 'The name is too long');
  if (!EMAIL_PATTERN.test(email)) throw httpError(400, 'Please enter a valid email address');
  if (!SELF_REGISTER_ROLES.includes(role)) throw httpError(400, 'Please choose a valid role');

  if (role === 'student') {
    if (!lrn) throw httpError(400, 'Students must have an LRN');
    if (!LRN_PATTERN.test(lrn)) throw httpError(400, 'The LRN must be exactly 12 digits');
  } else if (lrn && !/^[\w-]{1,30}$/.test(lrn)) {
    throw httpError(400, 'The ID number can only contain letters, numbers and dashes');
  }

  return { name, email, role, lrn };
}

module.exports = { cleanProfile, SELF_REGISTER_ROLES };
