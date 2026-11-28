// routes/lostItemRoutes.js  |  mounted at /api/lost
const express = require('express');
const upload = require('../middleware/upload');
const { verifyToken } = require('../middleware/authMiddleware');
const { addLostItem, getMyLostItems } = require('../controllers/lostItemController');

const router = express.Router();

// GET /api/lost/my  | my lost reports
router.get('/my', verifyToken, getMyLostItems);

// POST /api/lost  | submit a lost item (the photo field is called "photo")
router.post('/', verifyToken, upload.single('photo'), addLostItem);

module.exports = router;
