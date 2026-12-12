const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'rahasia_apotek_afhiat_farma_2026';

// Register user baru
async function register(req, res) {
  try {
    const { name, username, password, role } = req.body;

    if (!name || !username || !password) {
      return res.status(400).json({
        status: 'fail',
        message: 'Nama, username, dan password wajib diisi.',
      });
    }

    const userRole = role === 'ADMIN' ? 'ADMIN' : 'KASIR';
    const passwordHash = await bcrypt.hash(password, 10);

    const [result] = await db.query(
      'INSERT INTO users (name, username, password_hash, role) VALUES (?, ?, ?, ?)',
      [name.trim(), username.trim().toLowerCase(), passwordHash, userRole]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Akun berhasil dibuat.',
      data: {
        id: result.insertId,
        name: name.trim(),
        username: username.trim().toLowerCase(),
        role: userRole,
      },
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ status: 'fail', message: 'Username sudah digunakan.' });
    }
    return res.status(500).json({ status: 'error', message: error.message });
  }
}

// Login & Generate Token JWT
async function login(req, res) {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        status: 'fail',
        message: 'Username dan password wajib diisi.',
      });
    }

    const [rows] = await db.query(
      'SELECT id, name, username, password_hash, role FROM users WHERE username = ?',
      [username.trim().toLowerCase()]
    );

    if (rows.length === 0) {
      return res.status(401).json({ status: 'fail', message: 'Username atau password salah.' });
    }

    const user = rows[0];
    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ status: 'fail', message: 'Username atau password salah.' });
    }

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    return res.json({
      status: 'success',
      message: 'Login berhasil!',
      data: {
        token,
        user: {
          id: user.id,
          name: user.name,
          username: user.username,
          role: user.role,
        },
      },
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
}

module.exports = { register, login };