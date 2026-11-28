// middleware/authMiddleware.js
const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Checks the "Authorization: Bearer <token>" header and sets req.user.
function verifyToken(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ message: 'Please log in first' });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET); // { id, role }
    if (!Number.isInteger(payload.id)) throw new Error('old token');

    // The account must still exist (it may have been deleted), and the role is read
    // from the database so a change of role takes effect straight away.
    const user = User.findById(payload.id);
    if (!user) throw new Error('account deleted');

    req.user = { id: user.id, role: user.role };
    next();
  } catch (error) {
    res.status(401).json({ message: 'Your session has expired. Please log in again.' });
  }
}

// Usage: router.get('/x', verifyToken, requireRole('admin'), handler)
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Access denied' });
    }
    next();
  };
}

module.exports = { verifyToken, requireRole };
