// middleware/upload.js  |  photo uploads (multer)
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Where photos are saved. Change it with UPLOADS_DIR in .env (needed when hosting, e.g. /data/uploads).
// Resolved to an absolute path, so it works no matter where the server is started from.
const uploadsDir = path.resolve(__dirname, '..', process.env.UPLOADS_DIR || 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }, // 5 MB
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_TYPES.includes(file.mimetype) || !ALLOWED_EXTENSIONS.includes(ext)) {
      const error = new Error('Only JPG, PNG, WEBP or GIF photos are allowed');
      error.status = 400;
      return cb(error);
    }
    cb(null, true);
  }
});

// Deletes the photo that was just uploaded (used when the form turns out to be invalid).
async function removeUploadedFile(req) {
  if (!req.file) return;
  try {
    await fs.promises.unlink(path.join(uploadsDir, req.file.filename));
  } catch (error) {
    /* already gone, nothing to do */
  }
}

// Deletes photos by file name (used when an account is deleted). Never throws.
async function removeStoredFiles(filenames) {
  for (const name of filenames || []) {
    try {
      await fs.promises.unlink(path.join(uploadsDir, path.basename(name)));
    } catch (error) {
      /* already gone */
    }
  }
}

module.exports = upload;
module.exports.removeStoredFiles = removeStoredFiles;
module.exports.uploadsDir = uploadsDir;
module.exports.removeUploadedFile = removeUploadedFile;
