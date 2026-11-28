// controllers/lostItemController.js
const LostItem = require('../models/LostItem');
const { removeUploadedFile } = require('../middleware/upload');
const { matchNewLostItem } = require('../utils/matcher');
const claimRules = require('../utils/claimRules');
const { clean, stripLabel, parseKeywords, parseDate, isFuture, httpError } = require('../utils/normalize');

exports.addLostItem = async (req, res) => {
  try {
    const itemName = clean(stripLabel(clean(req.body.itemName)));
    const category = clean(req.body.category).toLowerCase();
    const description = stripLabel(clean(req.body.description));
    const location = clean(req.body.location);
    const dateLost = parseDate(req.body.dateLost);

    if (!itemName) throw httpError(400, 'Please enter the item name');
    if (!category) throw httpError(400, 'Please select a category');
    if (!dateLost) throw httpError(400, 'Please choose the date you lost it');
    if (isFuture(dateLost)) throw httpError(400, 'The date cannot be in the future');
    if (!location) throw httpError(400, 'Please tell us where you lost it');

    // Claim Verification Question: both parts are required and checked here on the server.
    const question = clean(req.body.verificationQuestion);
    const answer = clean(req.body.verificationAnswer);
    if (!question) throw httpError(400, 'Please write a verification question only you can answer');
    if (question.length < claimRules.QUESTION_MIN) {
      throw httpError(400, `The verification question is too short (at least ${claimRules.QUESTION_MIN} characters)`);
    }
    if (question.length > claimRules.QUESTION_MAX) {
      throw httpError(400, `The verification question is too long (maximum ${claimRules.QUESTION_MAX} characters)`);
    }
    if (!answer) throw httpError(400, 'Please enter the correct answer to your verification question');
    if (answer.length > claimRules.ANSWER_MAX) {
      throw httpError(400, `The answer is too long (maximum ${claimRules.ANSWER_MAX} characters)`);
    }
    if (claimRules.normalizeAnswer(answer).length < 2) {
      throw httpError(400, 'The answer is too short. Use at least 2 letters or numbers');
    }
    if (claimRules.normalizeAnswer(answer) === claimRules.normalizeAnswer(question)) {
      throw httpError(400, 'The answer cannot be the same as the question');
    }
    const verificationAnswerHash = await claimRules.hashAnswer(answer);

    const item = LostItem.create({
      userId: req.user.id, // set by the login check
      itemName,
      category,
      description,
      keywords: parseKeywords(req.body.keywords),
      dateLost: dateLost.toISOString().slice(0, 10),
      location,
      image: req.file ? req.file.filename : null,
      verificationQuestion: question,
      verificationAnswerHash
    });

    // If a matching found item is already waiting, link them now.
    const result = matchNewLostItem(item);

    res.status(201).json({
      message: 'Lost item submitted successfully',
      autoMatched: result.matched,
      matchScore: result.score,
      data: LostItem.findById(item.id)
    });
  } catch (error) {
    await removeUploadedFile(req);
    throw error;
  }
};

// GET /api/lost/my  |  the logged-in user's own lost reports
exports.getMyLostItems = async (req, res) => {
  res.json(LostItem.findByUser(req.user.id));
};
