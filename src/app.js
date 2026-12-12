const express = require('express');
const cors = require('cors');
const multer = require('multer');
require('dotenv').config();

const productRoutes = require('./routes/productRoutes');
const invoiceRoutes = require('./routes/invoiceRoutes');
const saleRoutes = require('./routes/saleRoutes');
const inventoryRoutes = require('./routes/inventoryRoutes');
const authRoutes = require('./routes/authRoutes');

const { verifyToken, requireAdmin } = require('./middlewares/authMiddleware');
const fe = require('./controllers/feAdapterController');

const app = express();
const uploadNota = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // Maks 10 MB untuk foto nota/faktur
});

app.use(cors());
app.use(express.json({ limit: '10mb' })); // Diperbesar agar mendukung upload foto base64 dari FE
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Route Health Check
app.get('/', (req, res) => {
  res.json({ message: 'API Apotek Afhiat Farma berjalan!' });
});

// ==========================================
// 1. AUTH (Login & Cek Sesi FE + Register)
// ==========================================
app.post('/api/auth/login', fe.feLogin);
app.get('/api/auth/me', verifyToken, fe.feMe);
app.post('/api/auth/logout', (req, res) => res.json({ status: 'ok' }));
app.use('/api/auth', authRoutes); // Menangani POST /api/auth/register

// ==========================================
// 2. DASHBOARD & PRODUK (Kompatibel FE + Batch FEFO)
// ==========================================
app.get('/api/dashboard', verifyToken, fe.feDashboard);

app.get('/api/products', fe.feGetProducts);
app.post('/api/products', verifyToken, requireAdmin, fe.feCreateProduct);
app.put('/api/products/:id', verifyToken, requireAdmin, fe.feUpdateProduct);
app.delete('/api/products/:id', verifyToken, requireAdmin, fe.feDeleteProduct);
app.use('/api/products', productRoutes); // Menangani GET /api/products/:id/batches

// ==========================================
// 3. SUPPLIER (CRUD Master Supplier)
// ==========================================
app.get('/api/suppliers', verifyToken, fe.feGetSuppliers);
app.post('/api/suppliers', verifyToken, requireAdmin, fe.feCreateSupplier);
app.put('/api/suppliers/:id', verifyToken, requireAdmin, fe.feUpdateSupplier);
app.delete('/api/suppliers/:id', verifyToken, requireAdmin, fe.feDeleteSupplier);

// ==========================================
// 4. STOK MASUK, SCAN NOTA OCR & STOK KELUAR FEFO (FE)
// ==========================================
app.get('/api/stock/masuk', verifyToken, fe.feGetStockIn);
app.post('/api/stock/masuk', verifyToken, fe.feCreateStockIn);
app.post(
  '/api/stock/scan-nota',
  verifyToken,
  uploadNota.any(),
  (req, res, next) => {
    if (req.files && req.files.length > 0) req.file = req.files[0];
    next();
  },
  fe.feScanNota
);

app.get('/api/stock/keluar', verifyToken, fe.feGetStockOut);
app.post('/api/stock/keluar', verifyToken, fe.feCreateStockOut);

// ==========================================
// 5. RIWAYAT MUTASI & EKSPOR CSV
// ==========================================
app.get('/api/history', verifyToken, fe.feGetHistory);
app.get('/api/history/export.csv', verifyToken, fe.feExportHistoryCsv);

// ==========================================
// 6. SARAN ORDER / PROCUREMENT & AI FALLBACK
// ==========================================
app.get('/api/procurement', verifyToken, fe.feGetProcurement);
app.get('/api/procurement/status', (req, res) =>
  res.json({ status: 'ok', ai: { status: 'fallback', engine: 'express-moving-average' } })
);
app.get('/api/procurement/insights', (req, res) =>
  res.json({ status: 'ok', source: 'express', data: { model_evaluation: null } })
);
app.post('/api/procurement/refresh', verifyToken, (req, res) =>
  res.json({
    status: 'ok',
    source: 'local_fallback',
    active_model: 'MovingAverage',
    message: 'Saran order berhasil diperbarui dari database MariaDB.',
  })
);
app.post('/api/chatbot', verifyToken, (req, res) =>
  res.json({
    status: 'ok',
    reply: 'Layanan asisten AI sedang dalam mode cadangan. Gunakan menu Dasbor, Data Produk, Stok Masuk/Keluar, atau Saran Order untuk mengelola inventaris.',
    source: 'express_fallback',
  })
);

// ==========================================
// 7. ROUTES UTAMA STANDAR (Sesuai API_DOCS.md)
// ==========================================
app.use('/api/invoices', invoiceRoutes);
app.use('/api/sales', saleRoutes);
app.use('/api/inventory', inventoryRoutes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server Express aktif di http://localhost:${PORT}`);
});