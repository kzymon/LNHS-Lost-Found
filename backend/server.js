// server.js  |  entry point for the backend
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const errorHandler = require('./middleware/errorHandler');
const { uploadsDir } = require('./middleware/upload');

const app = express();
app.disable('x-powered-by');

// ---------- Global middleware ----------
// CORS_ORIGIN="http://127.0.0.1:5500,http://localhost:5500" limits who may call the API.
// Leave it empty while developing to allow everyone.
const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : true }));
app.use(express.json({ limit: '1mb' }));

// Uploaded photos:  /uploads/<filename>
app.use(
  '/uploads',
  express.static(uploadsDir, {
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff')
  })
);

// ---------- API routes ----------
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/lost', require('./routes/lostItemRoutes'));
app.use('/api/found', require('./routes/foundItemRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));

// Unknown /api/... address
app.use('/api', (req, res) => {
  res.status(404).json({ message: 'Not found' });
});

// ---------- Website (optional) ----------
// If the "frontend" folder sits next to "backend", the server also serves the pages:
//   http://localhost:5000  ->  opens the home page
const frontendDir = path.join(__dirname, '..', 'frontend');
if (fs.existsSync(frontendDir)) {
  app.use(express.static(frontendDir));
}

app.use(errorHandler);

// ---------- Start ----------
function checkEnv() {
  if (!process.env.JWT_SECRET) {
    console.error('❌ JWT_SECRET is missing in .env  (see .env.example)');
    process.exit(1);
  }
}

function start() {
  checkEnv();
  require('./config/db'); // opens the SQLite file and creates the tables if needed
  console.log('✅ SQLite database ready');

  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`🚀 Server running at http://localhost:${PORT}`);
  });
}

if (require.main === module) start();

module.exports = app;
