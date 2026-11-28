// controllers/foundItemController.js
const FoundItem = require('../models/FoundItem');
const { removeUploadedFile } = require('../middleware/upload');
const { matchNewFoundItem } = require('../utils/matcher');
const { clean, stripLabel, parseKeywords, parseDate, isFuture, httpError } = require('../utils/normalize');

exports.addFoundItem = async (req, res) => {
  try {
    const category = clean(req.body.category).toLowerCase();
    const description = stripLabel(clean(req.body.description));
    const location = clean(req.body.location);
    const dateFound = parseDate(req.body.dateFound);

    if (!category) throw httpError(400, 'Please select a category');
    if (!dateFound) throw httpError(400, 'Please choose the date you found it');
    if (isFuture(dateFound)) throw httpError(400, 'The date cannot be in the future');
    if (!location) throw httpError(400, 'Please tell us where you found it');

    const item = FoundItem.create({
      userId: req.user.id,
      category,
      description,
      keywords: parseKeywords(req.body.keywords),
      dateFound: dateFound.toISOString().slice(0, 10),
      location,
      image: req.file ? req.file.filename : null
    });

    // Look for the best waiting lost item and link them if the score is high enough.
    const result = matchNewFoundItem(item);

    res.status(201).json({
      message: 'Found item submitted successfully',
      autoMatched: result.matched,
      matchScore: result.score,
      // true when the matched lost report has a Claim Verification Question the finder must answer
      claimRequired: result.matched ? !!(FoundItem.findClaimContext(item.id) || {}).answer_hash : false,
      data: FoundItem.findById(item.id)
    });
  } catch (error) {
    await removeUploadedFile(req);
    throw error;
  }
};

// GET /api/found/my  |  the logged-in user's own found reports
exports.getMyFoundItems = async (req, res) => {
  res.json(FoundItem.findByUser(req.user.id));
};
