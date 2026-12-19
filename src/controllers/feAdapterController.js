const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { extractTextFromImage, parseAndMatchInvoice } = require('../services/invoiceOcrService');
const { answerChatbot } = require('../services/chatbotService');
const JWT_SECRET = process.env.JWT_SECRET || 'rahasia_apotek_afhiat_farma_2026';

const {
  getWibDateString,
  checkAiHealth,
  predictBatch,
} = require('../services/aiClient');

function mapUserForFe(user) {
  return {
    id: user.id,
    username: user.username,
    nama_lengkap: user.name,
    role: user.role === 'ADMIN' ? 'pemilik' : 'pengelola',
  };
}

// ==========================================
// 1. AUTH (/api/auth/login, /me, /logout)
// ==========================================
async function feLogin(req, res) {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ message: 'Username dan password wajib diisi.' });
    }

    const [rows] = await db.query(
      'SELECT id, name, username, password_hash, role FROM users WHERE LOWER(username) = LOWER(?)',
      [String(username).trim()]
    );
    if (rows.length === 0) {
      return res.status(401).json({ message: 'Username atau password tidak sesuai.' });
    }

    const user = rows[0];
    const valid = await bcrypt.compare(String(password), user.password_hash);
    if (!valid) {
      return res.status(401).json({ message: 'Username atau password tidak sesuai.' });
    }

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    const mappedUser = mapUserForFe(user);
    return res.json({
      status: 'success',
      token,
      user: mappedUser,
      data: { token, user: mappedUser },
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feMe(req, res) {
  try {
    const [rows] = await db.query(
      'SELECT id, name, username, role FROM users WHERE id = ?',
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: 'User tidak ditemukan.' });
    }
    return res.json({ user: mapUserForFe(rows[0]) });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

// ==========================================
// 2. DASHBOARD (/api/dashboard)
// ==========================================
async function feDashboard(req, res) {
  try {
    const queryDays = parseInt(req.query.days, 10) === 30 ? 30 : 7;

    const [products] = await db.query(`
      SELECT p.id AS id_produk, p.name AS nama_produk, COALESCE(c.name, 'Lainnya') AS kategori,
             p.sell_unit AS satuan, p.min_stock AS stok_minimum, p.safety_stock, p.lead_time_days,
             COALESCE(SUM(sb.current_qty), 0) AS stok_saat_ini
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN stock_batches sb ON p.id = sb.product_id AND sb.current_qty > 0
      WHERE p.is_active = TRUE
      GROUP BY
        p.id, p.name, c.name, p.sell_unit, p.min_stock, p.safety_stock, p.lead_time_days
    `);

    const [[{ total_supplier }]] = await db.query('SELECT COUNT(*) AS total_supplier FROM suppliers');
    const [salesRows] = await db.query(`
      SELECT s.id AS id_transaksi, DATE_FORMAT(s.transaction_date, '%Y-%m-%d') AS tanggal,
             si.product_id AS id_produk, p.name AS nama_produk, p.sell_unit AS satuan,
             COALESCE(c.name, 'Lainnya') AS kategori, si.quantity AS jumlah_terjual, si.subtotal AS total_penjualan
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      JOIN products p ON si.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
      ORDER BY s.transaction_date DESC
    `);

    // Low stock
    const lowStock = products
      .map((p) => ({ ...p, stok_saat_ini: Number(p.stok_saat_ini) }))
      .filter((p) => p.stok_saat_ini < p.stok_minimum)
      .sort((a, b) => (b.stok_minimum - b.stok_saat_ini) - (a.stok_minimum - a.stok_saat_ini))
      .map((p) => {
        const isKritis = p.stok_saat_ini <= Math.max(1, Math.floor(p.stok_minimum * 0.25));
        const persentase = Math.min(100, Math.round((p.stok_saat_ini / Math.max(1, p.stok_minimum)) * 100));
        return {
          ...p,
          selisih: p.stok_minimum - p.stok_saat_ini,
          persentase,
          label: isKritis ? 'kritis' : 'menipis',
          warna: isKritis ? '#E11D48' : '#D97706',
        };
      });

    // Trend helper
    const buildTrend = (days) => {
      const formatBulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
      const maxDate = salesRows.length ? new Date(salesRows[0].tanggal) : new Date();
      const data = [];

      for (let i = days - 1; i >= 0; i--) {
        const dt = new Date(maxDate);
        dt.setDate(dt.getDate() - i);
        const dateStr = dt.toISOString().slice(0, 10);
        const [, m, d] = dateStr.split('-');
        const labelTanggal = `${d} ${formatBulan[parseInt(m, 10) - 1]}`;

        const dayItems = salesRows.filter((r) => r.tanggal === dateStr);
        const totalNominal = dayItems.reduce((acc, r) => acc + Number(r.total_penjualan || 0), 0);
        const totalUnit = dayItems.reduce((acc, r) => acc + Number(r.jumlah_terjual || 0), 0);
        const trxSet = new Set(dayItems.map((r) => r.id_transaksi));

        data.push({
          tanggal: dateStr,
          label_tanggal: labelTanggal,
          total_nominal: totalNominal,
          total_unit: totalUnit,
          jumlah_transaksi: trxSet.size,
        });
      }

      const totalNominal = data.reduce((a, b) => a + b.total_nominal, 0);
      const totalUnit = data.reduce((a, b) => a + b.total_unit, 0);
      const totalTrx = data.reduce((a, b) => a + b.jumlah_transaksi, 0);

      return {
        days,
        tanggal_awal: data[0]?.tanggal || null,
        tanggal_akhir: data[data.length - 1]?.tanggal || null,
        total_nominal: totalNominal,
        total_unit: totalUnit,
        jumlah_transaksi: totalTrx,
        rata_rata_harian: data.length ? Math.round(totalNominal / data.length) : 0,
        persentase_perubahan: 0,
        data,
      };
    };

    const trend7 = buildTrend(7);
    const trend30 = buildTrend(30);

    // Distribusi kategori & Top produk
    const catMap = new Map();
    const prodMap = new Map();
    const trxAll = new Set();
    let totalUnitAll = 0;
    let totalNominalAll = 0;

    for (const s of salesRows) {
      trxAll.add(s.id_transaksi);
      const qty = Number(s.jumlah_terjual || 0);
      const nom = Number(s.total_penjualan || 0);
      totalUnitAll += qty;
      totalNominalAll += nom;

      const c = catMap.get(s.kategori) || { kategori: s.kategori, total_unit: 0, total_nominal: 0 };
      c.total_unit += qty;
      c.total_nominal += nom;
      catMap.set(s.kategori, c);

      const pr = prodMap.get(s.id_produk) || {
        id_produk: s.id_produk,
        nama_produk: s.nama_produk,
        satuan: s.satuan,
        total_unit: 0,
        total_nominal: 0,
      };
      pr.total_unit += qty;
      pr.total_nominal += nom;
      prodMap.set(s.id_produk, pr);
    }

    const distribusi = Array.from(catMap.values())
      .sort((a, b) => b.total_unit - a.total_unit)
      .map((c) => ({
        ...c,
        persentase: totalUnitAll ? Math.round((c.total_unit / totalUnitAll) * 100) : 0,
      }));

    const topProduk = Array.from(prodMap.values())
      .sort((a, b) => b.total_unit - a.total_unit)
      .slice(0, 3);

    const recs = lowStock.slice(0, 5).map((p) => ({
      id_produk: p.id_produk,
      nama_produk: p.nama_produk,
      satuan: p.satuan,
      stok_saat_ini: p.stok_saat_ini,
      nama_supplier: null,
      prediksi_kebutuhan: Math.max(p.stok_minimum, 10),
      safety_stock: p.safety_stock || 5,
      lead_time_hari: p.lead_time_days || 2,
      rekomendasi_beli: Math.max(1, p.stok_minimum + (p.safety_stock || 5) - p.stok_saat_ini),
      status_prioritas: p.label === 'kritis' ? 'kritis' : 'perlu_pesan',
    }));

    return res.json({
      kpi: {
        total_produk: products.length,
        total_kategori: new Set(products.map((p) => p.kategori)).size,
        total_supplier,
        stok_menipis: lowStock.length,
        penjualan_total_unit: totalUnitAll,
        penjualan_total_nominal: totalNominalAll,
        jumlah_transaksi: trxAll.size,
        periode: salesRows[0]?.tanggal?.slice(0, 7) || new Date().toISOString().slice(0, 7),
        total_prioritas_pengadaan: lowStock.length,
        sparkline: trend7.data.map((d) => d.total_nominal),
      },
      sales_trend: queryDays === 30 ? trend30 : trend7,
      sales_trend_7d: trend7,
      sales_trend_30d: trend30,
      low_stock: lowStock,
      insight_penjualan: {
        distribusi_kategori: distribusi,
        top_produk: topProduk,
        produk_tertinggi: topProduk[0] || null,
        produk_terendah: topProduk[topProduk.length - 1] || null,
      },
      rekomendasi_ai: recs,
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

// ==========================================
// 3. PRODUCTS (/api/products)
// ==========================================
async function feGetProducts(req, res) {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const kategori = String(req.query.kategori || '').trim();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 10));

    const [rows] = await db.query(`
      SELECT p.id AS id_produk, p.name AS nama_produk, COALESCE(c.name, 'Umum / Lainnya') AS kategori,
             p.sell_unit AS satuan, p.buy_unit AS satuan_beli, p.pack_content AS isi_per_kemasan,
             p.sell_price AS harga_jual, p.min_stock AS stok_minimum,
             COALESCE(SUM(sb.current_qty), 0) AS stok_saat_ini
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN stock_batches sb ON p.id = sb.product_id AND sb.current_qty > 0
      WHERE p.is_active = TRUE
      GROUP BY
        p.id, p.name, c.name, p.sell_unit, p.buy_unit, p.pack_content, p.sell_price, p.min_stock
      ORDER BY p.id ASC
    `);

    const katMap = new Map();
    for (const r of rows) {
      katMap.set(r.kategori, (katMap.get(r.kategori) || 0) + 1);
    }
    const kategoriList = Array.from(katMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, n]) => ({ kategori: k, n }));

    const filtered = rows.filter((r) => {
      if (kategori && r.kategori !== kategori) return false;
      if (q) {
        return (
          r.id_produk.toLowerCase().includes(q) ||
          r.nama_produk.toLowerCase().includes(q) ||
          r.kategori.toLowerCase().includes(q)
        );
      }
      return true;
    });

    const total = filtered.length;
    const paged = filtered.slice((page - 1) * limit, page * limit).map((r) => ({
      ...r,
      harga_jual: Number(r.harga_jual),
      stok_saat_ini: Number(r.stok_saat_ini),
      is_low_stock: Number(r.stok_saat_ini) < Number(r.stok_minimum) ? 1 : 0,
    }));

    return res.json({
      status: 'success',
      total,
      data: paged,
      meta: { total, page, limit, total_pages: Math.max(1, Math.ceil(total / limit)) },
      kategori: kategoriList,
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feCreateProduct(req, res) {
  try {
    const b = req.body || {};
    const id = String(b.id_produk || b.id || '').trim().toUpperCase();
    const nama = String(b.nama_produk || b.name || '').trim();
    const kategori = String(b.kategori || 'Umum / Lainnya').trim();
    const satuan = String(b.satuan || b.sell_unit || '').trim();
    const satuanBeli = String(b.satuan_beli || b.buy_unit || 'Box').trim();
    const isiKemasan = Math.max(1, parseInt(b.isi_per_kemasan ?? b.pack_content, 10) || 1);
    const harga = Number(b.harga_jual ?? b.sell_price);
    const min = Number(b.stok_minimum ?? b.min_stock);
    const stokAwal = Math.max(0, Number(b.stok_saat_ini) || 0);

    if (!id || !nama || !satuan || Number.isNaN(harga) || Number.isNaN(min)) {
      return res.status(400).json({ message: 'Kolom wajib produk harus diisi dengan benar.' });
    }

    let [catRows] = await db.query('SELECT id FROM categories WHERE name = ? LIMIT 1', [kategori]);
    let catId;
    if (catRows.length > 0) {
      catId = catRows[0].id;
    } else {
      const [insCat] = await db.query('INSERT INTO categories (name) VALUES (?)', [kategori]);
      catId = insCat.insertId;
    }

    await db.query(
      `INSERT INTO products (id, category_id, name, sell_unit, buy_unit, pack_content, sell_price, min_stock, safety_stock, lead_time_days, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 2, TRUE)`,
      [id, catId, nama, satuan, satuanBeli, isiKemasan, harga, min, Math.max(1, Math.floor(min / 2))]
    );

    if (stokAwal > 0) {
      await db.query(
        `INSERT INTO stock_batches (product_id, initial_qty, current_qty, unit, buy_price, expiry_date)
         VALUES (?, ?, ?, ?, 0, DATE_ADD(CURDATE(), INTERVAL 2 YEAR))`,
        [id, stokAwal, stokAwal, satuan]
      );
    }

    return res.status(201).json({
      message: 'Produk berhasil ditambahkan.',
      data: { id_produk: id, nama_produk: nama, kategori, satuan, satuan_beli: satuanBeli, isi_per_kemasan: isiKemasan, harga_jual: harga, stok_minimum: min, stok_saat_ini: stokAwal },
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'ID produk sudah dipakai.' });
    }
    return res.status(500).json({ message: err.message });
  }
}

async function feUpdateProduct(req, res) {
  try {
    const { id } = req.params;
    const b = req.body || {};
    const [existing] = await db.query('SELECT * FROM products WHERE id = ? AND is_active = TRUE', [id]);
    if (existing.length === 0) return res.status(404).json({ message: 'Produk tidak ditemukan.' });

    const cur = existing[0];
    let catId = cur.category_id;
    if (b.kategori) {
      const [catRows] = await db.query('SELECT id FROM categories WHERE name = ? LIMIT 1', [b.kategori.trim()]);
      catId = catRows.length ? catRows[0].id : (await db.query('INSERT INTO categories (name) VALUES (?)', [b.kategori.trim()]))[0].insertId;
    }

    await db.query(
      `UPDATE products SET category_id = ?, name = ?, sell_unit = ?, buy_unit = ?, pack_content = ?, sell_price = ?, min_stock = ? WHERE id = ?`,
      [
        catId,
        b.nama_produk ?? b.name ?? cur.name,
        b.satuan ?? b.sell_unit ?? cur.sell_unit,
        b.satuan_beli ?? b.buy_unit ?? cur.buy_unit,
        b.isi_per_kemasan ?? b.pack_content ?? cur.pack_content,
        b.harga_jual ?? b.sell_price ?? cur.sell_price,
        b.stok_minimum ?? b.min_stock ?? cur.min_stock,
        id,
      ]
    );

    return res.json({ message: 'Produk berhasil diperbarui.', data: { id_produk: id } });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feDeleteProduct(req, res) {
  try {
    const { id } = req.params;
    const [result] = await db.query('UPDATE products SET is_active = FALSE WHERE id = ? AND is_active = TRUE', [id]);
    if (result.affectedRows === 0) return res.status(404).json({ message: 'Produk tidak ditemukan.' });
    return res.json({ message: 'Produk berhasil dihapus.' });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

// ==========================================
// 4. SUPPLIERS (/api/suppliers)
// ==========================================
async function feGetSuppliers(req, res) {
  try {
    const [rows] = await db.query(`
      SELECT s.id, s.name AS nama_supplier, COALESCE(s.contact, '') AS kontak,
             COALESCE(s.address, '') AS alamat, COALESCE(s.lead_time_days, 2) AS lead_time_hari,
             COUNT(pi.id) AS jumlah_pengiriman
      FROM suppliers s
      LEFT JOIN purchase_invoices pi ON s.id = pi.supplier_id
      GROUP BY s.id, s.name, s.contact, s.address, s.lead_time_days
      ORDER BY s.name ASC
    `);
    const avg = rows.length
      ? Number((rows.reduce((a, r) => a + Number(r.lead_time_hari || 0), 0) / rows.length).toFixed(1))
      : 0;
    const totalPengiriman = rows.reduce((a, r) => a + Number(r.jumlah_pengiriman || 0), 0);

    return res.json({
      data: rows,
      meta: { total: rows.length, rata_rata_lead_time: avg, total_pengiriman: totalPengiriman },
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feCreateSupplier(req, res) {
  try {
    const { nama_supplier, kontak, alamat, lead_time_hari } = req.body || {};
    if (!nama_supplier || !nama_supplier.trim()) {
      return res.status(400).json({ message: 'Nama supplier wajib diisi.' });
    }
    const [ins] = await db.query(
      'INSERT INTO suppliers (name, contact, address, lead_time_days) VALUES (?, ?, ?, ?)',
      [nama_supplier.trim(), kontak || '', alamat || '', Number(lead_time_hari) || 2]
    );
    return res.status(201).json({
      message: 'Supplier berhasil ditambahkan.',
      data: { id: ins.insertId, nama_supplier: nama_supplier.trim(), kontak: kontak || '', alamat: alamat || '', lead_time_hari: Number(lead_time_hari) || 2 },
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feUpdateSupplier(req, res) {
  try {
    const { id } = req.params;
    const { nama_supplier, kontak, alamat, lead_time_hari } = req.body || {};
    await db.query(
      'UPDATE suppliers SET name = COALESCE(?, name), contact = COALESCE(?, contact), address = COALESCE(?, address), lead_time_days = COALESCE(?, lead_time_days) WHERE id = ?',
      [nama_supplier, kontak, alamat, lead_time_hari, id]
    );
    return res.json({ message: 'Supplier berhasil diperbarui.' });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feDeleteSupplier(req, res) {
  try {
    const { id } = req.params;
    await db.query('DELETE FROM suppliers WHERE id = ?', [id]);
    return res.json({ message: 'Supplier berhasil dihapus.' });
  } catch (err) {
    return res.status(409).json({ message: 'Supplier sudah dipakai di riwayat faktur sehingga tidak dapat dihapus.' });
  }
}

// ==========================================
// 5. STOCK IN, SCAN NOTA OCR & STOCK OUT (FEFO)
// ==========================================
async function feGetStockIn(req, res) {
  try {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const [rows] = await db.query(`
      SELECT sb.id, DATE_FORMAT(COALESCE(pi.purchase_date, CURDATE()), '%Y-%m-%d') AS tanggal_pencatatan,
             pi.supplier_id, COALESCE(s.name, 'Supplier Umum') AS nama_supplier,
             sb.product_id AS id_produk, p.name AS nama_produk, sb.initial_qty AS jumlah_masuk,
             sb.unit AS satuan, DATE_FORMAT(sb.expiry_date, '%Y-%m-%d') AS tanggal_kedaluwarsa,
             (SELECT COALESCE(SUM(current_qty), 0) FROM stock_batches WHERE product_id = sb.product_id) AS stok_sekarang
      FROM stock_batches sb
      JOIN products p ON sb.product_id = p.id
      LEFT JOIN purchase_invoices pi ON sb.invoice_id = pi.id
      LEFT JOIN suppliers s ON pi.supplier_id = s.id
      ORDER BY sb.id DESC
      LIMIT ?
    `, [limit]);
    return res.json({ data: rows });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feCreateStockIn(req, res) {
  const { tanggal_pencatatan, nama_supplier, id_produk, jumlah_masuk, satuan, tanggal_kedaluwarsa } = req.body || {};
  const qty = Number(jumlah_masuk) || 0;
  if (!id_produk || !nama_supplier || qty <= 0) {
    return res.status(400).json({ message: 'Produk, supplier, dan jumlah masuk (> 0) wajib diisi.' });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [supRows] = await conn.query('SELECT id FROM suppliers WHERE name = ? LIMIT 1', [nama_supplier.trim()]);
    const supplierId = supRows.length
      ? supRows[0].id
      : (await conn.query('INSERT INTO suppliers (name) VALUES (?)', [nama_supplier.trim()]))[0].insertId;

    const [prodRows] = await conn.query('SELECT name, sell_unit FROM products WHERE id = ?', [id_produk.trim().toUpperCase()]);
    if (prodRows.length === 0) throw new Error('Produk tidak ditemukan.');

    const purDate = tanggal_pencatatan || new Date().toISOString().slice(0, 10);
    const expDate = tanggal_kedaluwarsa || '2028-12-31';

    const [invRes] = await conn.query(
      'INSERT INTO purchase_invoices (supplier_id, invoice_number, purchase_date, total_amount) VALUES (?, ?, ?, 0)',
      [supplierId, `IN-${Date.now().toString().slice(-6)}`, purDate]
    );

    const [batchRes] = await conn.query(
      'INSERT INTO stock_batches (product_id, invoice_id, initial_qty, current_qty, unit, buy_price, expiry_date) VALUES (?, ?, ?, ?, ?, 0, ?)',
      [id_produk.trim().toUpperCase(), invRes.insertId, qty, qty, satuan || prodRows[0].sell_unit, expDate]
    );

    await conn.commit();
    return res.status(201).json({
      message: 'Stok masuk berhasil dicatat ke batch FEFO.',
      data: {
        id: batchRes.insertId,
        tanggal_pencatatan: purDate,
        nama_supplier: nama_supplier.trim(),
        id_produk: id_produk.trim().toUpperCase(),
        nama_produk: prodRows[0].name,
        jumlah_masuk: qty,
        satuan: satuan || prodRows[0].sell_unit,
        tanggal_kedaluwarsa: expDate,
      },
    });
  } catch (err) {
    await conn.rollback();
    return res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
}

async function feScanNota(req, res) {
  try {
    let imageBuffer = req.file ? req.file.buffer : null;
    if (!imageBuffer && req.body?.image_data) {
      const base64Data = String(req.body.image_data).replace(/^data:image\/\w+;base64,/, '');
      imageBuffer = Buffer.from(base64Data, 'base64');
    }

    if (!imageBuffer) {
      return res.status(400).json({ message: 'Pilih atau ambil foto nota terlebih dahulu.' });
    }

    const rawText = await extractTextFromImage(imageBuffer);
    const parsed = await parseAndMatchInvoice(rawText);
    const firstItem = parsed.items[0] || null;
    const matched = firstItem?.matched_product || null;

    let matchedSup = null;
    if (parsed.supplier_name) {
      const [supRows] = await db.query('SELECT id, name FROM suppliers WHERE name LIKE ? LIMIT 1', [`%${parsed.supplier_name.slice(0, 12)}%`]);
      if (supRows.length) matchedSup = supRows[0];
    }

    return res.json({
      status: 'ok',
      source: 'tesseract_ocr',
      message: firstItem
        ? `Terbaca OCR: ${firstItem.detected_name} (${firstItem.match_confidence}% cocok) — silakan periksa sebelum simpan`
        : 'Teks faktur berhasil dipindai, silakan lengkapi item secara manual.',
      detected: {
        id_produk: matched ? matched.id : '',
        nama_produk: matched ? matched.name : firstItem?.detected_name || '',
        supplier_id: matchedSup ? matchedSup.id : '',
        nama_supplier: matchedSup ? matchedSup.name : parsed.supplier_name || '',
        jumlah_kemasan: firstItem ? firstItem.quantity : 1,
        satuan_beli: matched ? matched.buy_unit : firstItem?.unit || 'Box',
        isi_per_kemasan: matched ? matched.pack_content : 1,
        satuan: matched ? matched.sell_unit : 'Strip',
        tanggal_pencatatan: parsed.invoice_date || new Date().toISOString().slice(0, 10),
        tanggal_kedaluwarsa: firstItem?.expiry_date || '2028-12-31',
      },
    });
  } catch (err) {
    return res.status(500).json({ message: `Gagal memindai nota: ${err.message}` });
  }
}

async function feGetStockOut(req, res) {
  try {
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const [rows] = await db.query(`
      SELECT sa.id, DATE_FORMAT(sa.recorded_date, '%Y-%m-%d') AS tanggal_pencatatan,
             sa.product_id AS id_produk, p.name AS nama_produk, sa.quantity_out AS jumlah_keluar,
             sa.unit AS satuan, DATE_FORMAT(sa.expiry_date, '%Y-%m-%d') AS tanggal_kedaluwarsa,
             'penyesuaian' AS alasan_keluar, sa.reason AS keterangan_keluar,
             (SELECT COALESCE(SUM(current_qty), 0) FROM stock_batches WHERE product_id = sa.product_id) AS stok_sekarang
      FROM stock_adjustments sa
      JOIN products p ON sa.product_id = p.id
      ORDER BY sa.id DESC
      LIMIT ?
    `, [limit]);
    return res.json({ data: rows });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

// Memotong stok memakai algoritma FEFO baik untuk penjualan maupun adjustment
async function feCreateStockOut(req, res) {
  const { tanggal_pencatatan, id_produk, jumlah_keluar, alasan_keluar, keterangan_keluar } = req.body || {};
  const qty = Number(jumlah_keluar) || 0;
  const prodId = String(id_produk || '').trim().toUpperCase();
  const alasan = String(alasan_keluar || 'penjualan').trim().toLowerCase();
  const ket = String(keterangan_keluar || alasan).trim();

  if (!prodId || qty <= 0) {
    return res.status(400).json({ message: 'Produk dan jumlah keluar (> 0) wajib diisi.' });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [prodRows] = await conn.query('SELECT id, name, sell_unit, sell_price FROM products WHERE id = ?', [prodId]);
    if (prodRows.length === 0) throw new Error('Produk tidak ditemukan.');
    const product = prodRows[0];

    const [batches] = await conn.query(
      'SELECT id, current_qty, expiry_date FROM stock_batches WHERE product_id = ? AND current_qty > 0 ORDER BY expiry_date ASC FOR UPDATE',
      [prodId]
    );
    const totalAvail = batches.reduce((acc, b) => acc + Number(b.current_qty), 0);
    if (totalAvail < qty) {
      throw new Error(`Jumlah keluar (${qty}) melebihi stok tersedia (${totalAvail}).`);
    }

    const recDate = tanggal_pencatatan || new Date().toISOString().slice(0, 10);
    let remaining = qty;

    if (alasan === 'penjualan') {
      const saleId = `TRX-${Date.now()}`;
      const grandTotal = qty * Number(product.sell_price || 0);
      await conn.query('INSERT INTO sales (id, transaction_date, grand_total) VALUES (?, ?, ?)', [
        saleId,
        `${recDate} 12:00:00`,
        grandTotal,
      ]);

      for (const b of batches) {
        if (remaining <= 0) break;
        const take = Math.min(Number(b.current_qty), remaining);
        await conn.query('UPDATE stock_batches SET current_qty = current_qty - ? WHERE id = ?', [take, b.id]);
        await conn.query(
          'INSERT INTO sale_items (sale_id, product_id, batch_id, quantity, unit_price, subtotal) VALUES (?, ?, ?, ?, ?, ?)',
          [saleId, prodId, b.id, take, product.sell_price, take * Number(product.sell_price)]
        );
        remaining -= take;
      }
    } else {
      for (const b of batches) {
        if (remaining <= 0) break;
        const take = Math.min(Number(b.current_qty), remaining);
        await conn.query('UPDATE stock_batches SET current_qty = current_qty - ? WHERE id = ?', [take, b.id]);
        await conn.query(
          'INSERT INTO stock_adjustments (product_id, batch_id, recorded_date, quantity_out, unit, expiry_date, reason) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [prodId, b.id, recDate, take, product.sell_unit, b.expiry_date, `[${alasan}] ${ket}`]
        );
        remaining -= take;
      }
    }

    await conn.commit();
    return res.status(201).json({
      message: 'Stok keluar berhasil dicatat menggunakan metode FEFO.',
      data: {
        id_produk: prodId,
        nama_produk: product.name,
        jumlah_keluar: qty,
        alasan_keluar: alasan,
        keterangan_keluar: ket,
        tanggal_pencatatan: recDate,
      },
    });
  } catch (err) {
    await conn.rollback();
    return res.status(400).json({ message: err.message });
  } finally {
    conn.release();
  }
}

// ==========================================
// 6. HISTORY & CSV EXPORT (/api/history)
// ==========================================
async function fetchAllHistoryRows() {
  const [sales] = await db.query(`
    SELECT 'penjualan' AS jenis, DATE_FORMAT(s.transaction_date, '%Y-%m-%d') AS tanggal,
           s.id AS referensi, si.product_id AS id_produk, p.name AS nama_produk,
           -si.quantity AS perubahan_stok, p.sell_unit AS satuan,
           CONCAT('Penjualan Rp ', ROUND(si.subtotal)) AS keterangan
    FROM sale_items si
    JOIN sales s ON si.sale_id = s.id
    JOIN products p ON si.product_id = p.id
  `);

  const [stockIn] = await db.query(`
    SELECT 'stok_masuk' AS jenis, DATE_FORMAT(COALESCE(pi.purchase_date, CURDATE()), '%Y-%m-%d') AS tanggal,
           CONCAT('IN-', sb.id) AS referensi, sb.product_id AS id_produk, p.name AS nama_produk,
           sb.initial_qty AS perubahan_stok, sb.unit AS satuan,
           CONCAT('Dari ', COALESCE(s.name, 'Supplier')) AS keterangan
    FROM stock_batches sb
    JOIN products p ON sb.product_id = p.id
    LEFT JOIN purchase_invoices pi ON sb.invoice_id = pi.id
    LEFT JOIN suppliers s ON pi.supplier_id = s.id
  `);

  const [stockOut] = await db.query(`
    SELECT 'stok_keluar' AS jenis, DATE_FORMAT(sa.recorded_date, '%Y-%m-%d') AS tanggal,
           CONCAT('OUT-', sa.id) AS referensi, sa.product_id AS id_produk, p.name AS nama_produk,
           -sa.quantity_out AS perubahan_stok, sa.unit AS satuan, sa.reason AS keterangan
    FROM stock_adjustments sa
    JOIN products p ON sa.product_id = p.id
  `);

  return [...sales, ...stockIn, ...stockOut].sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)));
}

async function feGetHistory(req, res) {
  try {
    const jenis = String(req.query.jenis || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const all = await fetchAllHistoryRows();
    const rekapMap = new Map();
    for (const r of all) rekapMap.set(r.jenis, (rekapMap.get(r.jenis) || 0) + 1);

    const filtered = all.filter((r) => {
      if (jenis && jenis !== 'semua' && r.jenis !== jenis) return false;
      if (q) {
        return (
          r.referensi.toLowerCase().includes(q) ||
          r.nama_produk.toLowerCase().includes(q) ||
          r.keterangan.toLowerCase().includes(q)
        );
      }
      return true;
    });

    const total = filtered.length;
    return res.json({
      data: filtered.slice((page - 1) * limit, page * limit),
      meta: { total, page, limit, total_pages: Math.max(1, Math.ceil(total / limit)) },
      rekap: Array.from(rekapMap.entries()).map(([k, n]) => ({ jenis: k, n })),
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feExportHistoryCsv(req, res) {
  try {
    const rows = await fetchAllHistoryRows();
    const header = ['Tanggal', 'Jenis', 'Referensi', 'IDProduk', 'NamaProduk', 'PerubahanStok', 'Satuan', 'Keterangan'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [header.join(',')];
    for (const r of rows) {
      lines.push([r.tanggal, r.jenis, r.referensi, r.id_produk, r.nama_produk, r.perubahan_stok, r.satuan, r.keterangan].map(esc).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="riwayat-stok-afhiat-farma.csv"');
    return res.send(lines.join('\n'));
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}
// ==========================================
// 6. PROCUREMENT & AI FORECASTING (Modal v2.0.0)
// ==========================================
const AI_CACHE_TTL_MS = Math.max(0, Number(process.env.AI_CACHE_TTL_MS) || 5 * 60 * 1000);
let procurementCache = {
  expiresAt: 0,
  date: null,
  payload: null,
};

function buildLastNDates(endDateStr, days = 28) {
  const [y, m, d] = endDateStr.split('-').map(Number);
  const dates = [];
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1, d - i));
    dates.push(dt.toISOString().slice(0, 10));
  }
  return dates;
}

function buildLocalFallbackRow(p, nowIso, metode = 'MovingAverage_Express') {
  const stok = Math.max(0, Number(p.stok_saat_ini) || 0);
  const min = Number(p.stok_minimum) || 10;
  const safety = Number(p.safety_stock) || 5;
  const lt = Number(p.lead_time_days) || 2;
  const predNeed = Math.round(min * 0.9 * 100) / 100;
  const target = Math.max(min + safety, Math.ceil(predNeed + safety));

  let statusPrioritas = 'aman';
  let rekomendasiBeli = 0;
  if (stok <= safety || stok < min) {
    statusPrioritas = 'kritis';
    rekomendasiBeli = Math.max(1, target - stok);
  } else if (stok <= min + safety) {
    statusPrioritas = 'perlu_pesan';
    rekomendasiBeli = Math.max(0, target - stok);
  }

  return {
    id_produk: p.id_produk,
    nama_produk: p.nama_produk,
    kategori: p.kategori,
    satuan: p.satuan,
    stok_saat_ini: stok,
    stok_minimum: min,
    prediksi_kebutuhan: predNeed,
    safety_stock: safety,
    safety_stock_db: safety,
    lead_time_hari: lt,
    rekomendasi_beli: rekomendasiBeli,
    status_prioritas: statusPrioritas,
    metode_prediksi: metode,
    segmen: null,
    status_restock: null,
    pred_h1: null,
    pred_h2: null,
    pred_h3: null,
    pred_3d_sum: null,
    demand_3d_p50: null,
    buffer_3d_p80: null,
    demand_3d_p90: null,
    generated_at: nowIso,
    nama_supplier: null,
  };
}

function mapAiPredictionToRow(p, pred, nowIso) {
  const statusRestock = pred?.status_restock;
  const segmen = pred?.segmen || 'Unknown_New_SKU';

  // Fallback lokal untuk SKU di luar 589 registry atau stok null
  if (
    !pred ||
    statusRestock === 'Data Belum Cukup' ||
    statusRestock === 'Stok Belum Diketahui' ||
    segmen === 'Unknown_New_SKU'
  ) {
    return {
      ...buildLocalFallbackRow(p, nowIso, 'Fallback_Local (SKU Baru)'),
      segmen,
      status_restock: statusRestock || 'Data Belum Cukup',
    };
  }

  const stok = Math.max(0, Number(p.stok_saat_ini) || 0);
  const min = Number(p.stok_minimum) || 10;
  const safetyDb = Number(p.safety_stock) || 5;
  const lt = Number(p.lead_time_days) || 2;

  const statusMap = {
    'Order Now': 'kritis',
    Monitor: 'perlu_pesan',
    Sufficient: 'aman',
  };
  const statusPrioritas = statusMap[statusRestock] || 'aman';

  const predSum = Number(pred.pred_3d_sum) || 0;
  const p50 = Number(pred.demand_3d_p50) || 0;
  const p80 = Number(pred.buffer_3d_p80) || 0;
  const p90 = Number(pred.demand_3d_p90) || 0;
  const bufferGap = Math.max(0, Math.round((p80 - p50) * 100) / 100);

  return {
    id_produk: p.id_produk,
    nama_produk: p.nama_produk,
    kategori: p.kategori,
    satuan: p.satuan,
    stok_saat_ini: stok,
    stok_minimum: min,
    prediksi_kebutuhan: Math.round(predSum * 100) / 100,
    safety_stock: bufferGap,
    safety_stock_db: safetyDb,
    lead_time_hari: lt,
    rekomendasi_beli: Math.max(0, Number(pred.rekomendasi_restock_qty) || 0),
    status_prioritas: statusPrioritas,
    metode_prediksi: segmen,
    segmen,
    status_restock: statusRestock,
    pred_h1: Number(pred.pred_h1) || 0,
    pred_h2: Number(pred.pred_h2) || 0,
    pred_h3: Number(pred.pred_h3) || 0,
    pred_3d_sum: predSum,
    demand_3d_p50: p50,
    buffer_3d_p80: p80,
    demand_3d_p90: p90,
    generated_at: nowIso,
    nama_supplier: null,
  };
}

async function computeProcurementData({ forceRefresh = false } = {}) {
  const todayWib = getWibDateString();
  const nowMs = Date.now();

  if (
    !forceRefresh &&
    procurementCache.payload &&
    procurementCache.date === todayWib &&
    procurementCache.expiresAt > nowMs
  ) {
    return procurementCache.payload;
  }

  // Patuh ONLY_FULL_GROUP_BY TiDB Cloud
  const [products] = await db.query(`
    SELECT
      p.id AS id_produk,
      p.name AS nama_produk,
      COALESCE(c.name, 'Lainnya') AS kategori,
      p.sell_unit AS satuan,
      p.min_stock AS stok_minimum,
      p.safety_stock,
      p.lead_time_days,
      COALESCE(SUM(sb.current_qty), 0) AS stok_saat_ini
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    LEFT JOIN stock_batches sb ON p.id = sb.product_id AND sb.current_qty > 0
    WHERE p.is_active = TRUE
    GROUP BY p.id, p.name, c.name, p.sell_unit, p.min_stock, p.safety_stock, p.lead_time_days
  `);

  const [[ltRow]] = await db.query(
    'SELECT COALESCE(AVG(lead_time_days), 2) AS avg_lt FROM suppliers'
  );
  const avgLeadTime = Math.round((Number(ltRow?.avg_lt) || 2) * 10) / 10;

  // Ambil riwayat penjualan 28 hari terakhir (WIB) untuk fitur rolling live
  const dateList = buildLastNDates(todayWib, 28);
  const startDate = dateList[0];
  const [sales28Rows] = await db.query(
    `SELECT
       si.product_id AS id_produk,
       DATE_FORMAT(s.transaction_date, '%Y-%m-%d') AS tanggal,
       SUM(si.quantity) AS total_qty
     FROM sale_items si
     JOIN sales s ON si.sale_id = s.id
     WHERE DATE(s.transaction_date) BETWEEN ? AND ?
     GROUP BY si.product_id, DATE_FORMAT(s.transaction_date, '%Y-%m-%d')`,
    [startDate, todayWib]
  );

  // Kirim riwayat 28 hari hanya jika DB benar-benar memiliki transaksi live di rentang ini
  const hasLiveSalesWindow = sales28Rows.length > 0;
  const salesMatrix = new Map();
  if (hasLiveSalesWindow) {
    for (const r of sales28Rows) {
      let byDate = salesMatrix.get(r.id_produk);
      if (!byDate) {
        byDate = new Map();
        salesMatrix.set(r.id_produk, byDate);
      }
      byDate.set(r.tanggal, Math.max(0, Number(r.total_qty) || 0));
    }
  }

  const nowIso = new Date().toISOString().slice(0, 19);
  let source = 'ai_service';
 let activeModel = 'v2.0-custom-split-hybrid';
  let aiSummaryStatus = null;
  let aiError = null;
  let rows = [];

  try {
    const batchItems = products.map((p) => {
      const item = {
        id_obat: p.id_produk,
        stok_saat_ini: Math.max(0, Number(p.stok_saat_ini) || 0),
        tanggal_prediksi: todayWib,
      };
      if (hasLiveSalesWindow) {
        const byDate = salesMatrix.get(p.id_produk);
        item.riwayat_penjualan_harian = dateList.map((tgl) => (byDate ? byDate.get(tgl) || 0 : 0));
      }
      return item;
    });

    const batchRes = await predictBatch(batchItems);
    const predMap = new Map(batchRes.predictions.map((pr) => [pr.id_obat, pr]));
    aiSummaryStatus = batchRes.summary_status;

    rows = products.map((p) => mapAiPredictionToRow(p, predMap.get(p.id_produk), nowIso));
  } catch (err) {
    source = 'local_fallback';
    activeModel = 'MovingAverage_Express';
    aiError = err.message;
    console.warn('[AI Fallback]', err.message);
    rows = products.map((p) => buildLocalFallbackRow(p, nowIso, activeModel));
  }

  const rank = { kritis: 0, perlu_pesan: 1, aman: 2 };
  rows.sort(
    (a, b) =>
      (rank[a.status_prioritas] ?? 2) - (rank[b.status_prioritas] ?? 2) ||
      b.rekomendasi_beli - a.rekomendasi_beli
  );

  // Rekap jumlah SKU per segmen model untuk insight dashboard
  const segmentCounts = {};
  for (const r of rows) {
    const key = r.segmen || r.metode_prediksi;
    segmentCounts[key] = (segmentCounts[key] || 0) + 1;
  }

  const payload = {
    source,
    active_model: activeModel,
    horizon_days: source === 'ai_service' ? 3 : 9,
    tanggal_prediksi: todayWib,
    live_history_sent: hasLiveSalesWindow,
    ...(aiError ? { ai_error: aiError } : {}),
    data: rows,
    summary: {
      total_produk: rows.length,
      kritis: rows.filter((r) => r.status_prioritas === 'kritis').length,
      perlu_pesan: rows.filter((r) => r.status_prioritas === 'perlu_pesan').length,
      aman: rows.filter((r) => r.status_prioritas === 'aman').length,
      total_rekomendasi_beli: rows.reduce((a, r) => a + r.rekomendasi_beli, 0),
      rata_rata_lead_time: avgLeadTime,
      ai_status_breakdown: aiSummaryStatus,
      segment_breakdown: segmentCounts,
    },
    generated_at: nowIso,
  };

  // Cache hasil AI saja; jika sedang fallback, biarkan request berikutnya coba AI lagi
  if (source === 'ai_service') {
    procurementCache = {
      expiresAt: Date.now() + AI_CACHE_TTL_MS,
      date: todayWib,
      payload,
    };
  }

  return payload;
}

async function feGetProcurement(req, res) {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const result = await computeProcurementData({ forceRefresh });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
}

async function feGetProcurementStatus(req, res) {
  try {
    const health = await checkAiHealth(10000);
    return res.json({
      status: 'ok',
      ai: { status: 'ok', service: 'modal-forecast-v2', ...health },
    });
  } catch (err) {
    return res.json({
      status: 'ok',
      ai: { status: 'fallback', engine: 'express-moving-average', detail: err.message },
    });
  }
}

async function feGetProcurementInsights(req, res) {
  try {
    const [resultSettled, healthSettled] = await Promise.allSettled([
      computeProcurementData({ forceRefresh: false }),
      checkAiHealth(8000),
    ]);

    if (resultSettled.status !== 'fulfilled') {
      throw resultSettled.reason;
    }

    const result = resultSettled.value;
    const health = healthSettled.status === 'fulfilled' ? healthSettled.value : null;
    const wapeMatch = health?.notes?.evaluation_caveat?.match(/WAPE\s+([\d.]+)%/i);

    const modelEvaluation = health
      ? {
          model_version: health.model_version || result.active_model,
          trained_until: health.trained_until || null,
          total_registered_skus: Number(health.total_registered_skus) || null,
          aggregate_daily_wape_pct: wapeMatch ? Number(wapeMatch[1]) : null,
          notes: health.notes || null,
        }
      : null;

    return res.json({
      status: 'ok',
      source: result.source,
      data: {
        active_model: health?.model_version || result.active_model,
        horizon_days: result.horizon_days,
        tanggal_prediksi: result.tanggal_prediksi,
        live_history_sent: result.live_history_sent,
        segment_breakdown: result.summary.segment_breakdown,
        ai_status_breakdown: result.summary.ai_status_breakdown,
        model_evaluation: modelEvaluation,
      },
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
}

async function feRefreshProcurement(req, res) {
  try {
    const result = await computeProcurementData({ forceRefresh: true });
    return res.json({
      status: 'ok',
      source: result.source,
      active_model: result.active_model,
      live_history_sent: result.live_history_sent,
      summary: result.summary,
      generated_at: result.generated_at,
      message:
        result.source === 'ai_service'
          ? 'Prediksi AI Modal v2.0.0 berhasil diperbarui.'
          : 'Layanan AI sedang tidak tersedia; menggunakan fallback lokal.',
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
}

// ==========================================
// 7. CHATBOT ASISTEN INVENTARIS (Gemini + Live DB)
// ==========================================
async function getProcurementSnapshotForChat({ allowLiveFetch = false } = {}) {
  if (procurementCache.payload && procurementCache.expiresAt > Date.now()) {
    return procurementCache.payload;
  }
  if (!allowLiveFetch) return null;

  return Promise.race([
    computeProcurementData({ forceRefresh: false }),
    new Promise((resolve) => setTimeout(() => resolve(null), 6000)),
  ]);
}

async function feChatbot(req, res) {
  try {
    const question = String(req.body?.question ?? req.body?.message ?? '').trim();
    if (!question) {
      return res.status(400).json({
        status: 'fail',
        message: 'Pertanyaan tidak boleh kosong.',
      });
    }

    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    const result = await answerChatbot({
      question,
      history,
      getProcurementSnapshot: getProcurementSnapshotForChat,
    });

    return res.json(result);
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
}
module.exports = {
  feLogin,
  feMe,
  feDashboard,
  feGetProducts,
  feCreateProduct,
  feUpdateProduct,
  feDeleteProduct,
  feGetSuppliers,
  feCreateSupplier,
  feUpdateSupplier,
  feDeleteSupplier,
  feGetStockIn,
  feCreateStockIn,
  feScanNota,
  feGetStockOut,
  feCreateStockOut,
  feGetHistory,
  feExportHistoryCsv,
 feGetProcurement,
  feGetProcurementStatus,
  feGetProcurementInsights,
  feRefreshProcurement,
  feGetProcurement,
  feGetProcurementStatus,
  feGetProcurementInsights,
  feRefreshProcurement,
  feChatbot,
};