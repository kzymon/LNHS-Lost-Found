// routes/adminRoutes.js  |  mounted at /api/admin  (admins only)
const express = require('express');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const {
  getMatches,
  getUnmatchedItems,
  approveReturn,
  declineMatch,
  deleteUnmatchedItem,
  getUsers,
  updateUser,
  deleteUser
} = require('../controllers/adminController');

const router = express.Router();

router.use(verifyToken, requireRole('admin'));

router.get('/matches', getMatches);
router.get('/unmatched', getUnmatchedItems);
router.put('/approve/:foundId', approveReturn);
router.put('/decline/:foundId', declineMatch);
router.delete('/unmatched/:type/:id', deleteUnmatchedItem);
router.get('/users', getUsers);
router.put('/users/:id', updateUser);
router.delete('/users/:id', deleteUser);

module.exports = router;
