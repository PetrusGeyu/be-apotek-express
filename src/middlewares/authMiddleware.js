const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || 'rahasia_apotek_afhiat_farma_2026';

// Cek apakah request membawa Bearer Token yang valid
function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      status: 'fail',
      message: 'Akses ditolak. Token autentikasi tidak ditemukan.',
    });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(403).json({
      status: 'fail',
      message: 'Token tidak valid atau sudah kedaluwarsa.',
    });
  }
}

// Cek apakah role user adalah ADMIN
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'ADMIN') {
    return res.status(403).json({
      status: 'fail',
      message: 'Akses ditolak. Fitur ini hanya untuk Admin/Apoteker.',
    });
  }
  next();
}

module.exports = { verifyToken, requireAdmin };