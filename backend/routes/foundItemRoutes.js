// routes/foundItemRoutes.js  |  mounted at /api/found
const express = require('express');
const upload = require('../middleware/upload');
const { verifyToken } = require('../middleware/authMiddleware');
const { addFoundItem, getMyFoundItems } = require('../controllers/foundItemController');
const { getClaim, submitClaim, requestManual } = require('../controllers/claimController');

const router = express.Router();

// GET /api/found/my  | my found reports
router.get('/my', verifyToken, getMyFoundItems);

// POST /api/found  | submit a found item (the photo field is called "photo")
router.post('/', verifyToken, upload.single('photo'), addFoundItem);

// GET  /api/found/:id/claim  | the owner's verification question (the finder only)
// POST /api/found/:id/claim  | answer it: { answer }
router.get('/:id/claim', verifyToken, getClaim);
router.post('/:id/claim', verifyToken, submitClaim);

// POST /api/found/:id/claim/manual  | "Request Manual Verification": { reason, evidence } (the admin decides)
router.post('/:id/claim/manual', verifyToken, requestManual);

module.exports = router;
