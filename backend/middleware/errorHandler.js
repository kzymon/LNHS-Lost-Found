// middleware/errorHandler.js  |  one place that turns errors into JSON
const multer = require('multer');

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'The photo is too large (maximum 5 MB)'
        : 'The photo could not be uploaded';
    return res.status(400).json({ message });
  }

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Invalid request' });
  }

  // SQLite: UNIQUE / CHECK / FOREIGN KEY problems
  if (typeof err.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT')) {
    const duplicate = err.code === 'SQLITE_CONSTRAINT_UNIQUE';
    return res
      .status(duplicate ? 409 : 400)
      .json({ message: duplicate ? 'That record already exists' : 'Invalid data' });
  }

  if (err.status && err.status < 500) {
    return res.status(err.status).json({ message: err.message });
  }

  console.error(err);
  res.status(500).json({
    message: 'Server error',
    ...(process.env.NODE_ENV !== 'production' && { error: err.message })
  });
}

module.exports = errorHandler;
