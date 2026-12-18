const db = require('../config/db');

// Ambil semua produk aktif beserta total stok dari seluruh batch
async function getAllProducts(req, res) {
  try {
    const [rows] = await db.query(`
      SELECT 
        p.id, p.category_id, p.name, c.name AS category, p.sell_unit, p.buy_unit,
        p.pack_content, p.sell_price, p.min_stock, p.safety_stock, p.lead_time_days,
        COALESCE(SUM(sb.current_qty), 0) AS total_stock
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN stock_batches sb ON p.id = sb.product_id AND sb.current_qty > 0
      WHERE p.is_active = TRUE
      GROUP BY
        p.id, p.category_id, p.name, c.name, p.sell_unit, p.buy_unit,
        p.pack_content, p.sell_price, p.min_stock, p.safety_stock, p.lead_time_days
      ORDER BY p.name ASC
    `);
    res.json({ status: 'success', total: rows.length, data: rows });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
}

// Ambil rincian batch suatu produk diurutkan berdasarkan FEFO (expiry_date ASC)
async function getProductBatches(req, res) {
  try {
    const { id } = req.params;
    const [rows] = await db.query(
      `SELECT id, batch_number, initial_qty, current_qty, unit, expiry_date
       FROM stock_batches
       WHERE product_id = ? AND current_qty > 0
       ORDER BY expiry_date ASC`,
      [id]
    );
    res.json({ status: 'success', product_id: id, data: rows });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
}

// CREATE: Tambah produk baru secara manual
async function createProduct(req, res) {
  try {
    const {
      id,
      category_id,
      name,
      sell_unit,
      buy_unit,
      pack_content,
      sell_price,
      min_stock,
      safety_stock,
      lead_time_days,
    } = req.body;

    if (!name || !sell_unit || sell_price === undefined) {
      return res.status(400).json({
        status: 'fail',
        message: 'Field name, sell_unit, dan sell_price wajib diisi.',
      });
    }

    const productId = id
      ? id.trim().toUpperCase()
      : `PRD-${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;

    const [catRows] = await db.query("SELECT id FROM categories WHERE name = 'Umum / Lainnya' LIMIT 1");
    const fallbackCatId = catRows.length > 0 ? catRows[0].id : 1;

    await db.query(
      `INSERT INTO products 
       (id, category_id, name, sell_unit, buy_unit, pack_content, sell_price, min_stock, safety_stock, lead_time_days, is_active) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [
        productId,
        category_id || fallbackCatId,
        name.trim(),
        sell_unit.trim(),
        (buy_unit || sell_unit).trim(),
        Number(pack_content) || 1,
        Number(sell_price),
        Number(min_stock) || 10,
        Number(safety_stock) || 5,
        Number(lead_time_days) || 2,
      ]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Produk baru berhasil ditambahkan.',
      data: { id: productId, name: name.trim() },
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ status: 'fail', message: 'ID produk sudah terdaftar.' });
    }
    return res.status(500).json({ status: 'error', message: error.message });
  }
}

// UPDATE: Ubah data master produk
async function updateProduct(req, res) {
  try {
    const { id } = req.params;
    const {
      category_id,
      name,
      sell_unit,
      buy_unit,
      pack_content,
      sell_price,
      min_stock,
      safety_stock,
      lead_time_days,
    } = req.body;

    const [existing] = await db.query('SELECT * FROM products WHERE id = ? AND is_active = TRUE', [id]);
    if (existing.length === 0) {
      return res.status(404).json({ status: 'fail', message: 'Produk tidak ditemukan.' });
    }

    const current = existing[0];

    await db.query(
      `UPDATE products SET 
        category_id = ?, name = ?, sell_unit = ?, buy_unit = ?, 
        pack_content = ?, sell_price = ?, min_stock = ?, safety_stock = ?, lead_time_days = ?
       WHERE id = ?`,
      [
        category_id ?? current.category_id,
        name ? name.trim() : current.name,
        sell_unit ? sell_unit.trim() : current.sell_unit,
        buy_unit ? buy_unit.trim() : current.buy_unit,
        pack_content !== undefined ? Number(pack_content) : current.pack_content,
        sell_price !== undefined ? Number(sell_price) : current.sell_price,
        min_stock !== undefined ? Number(min_stock) : current.min_stock,
        safety_stock !== undefined ? Number(safety_stock) : current.safety_stock,
        lead_time_days !== undefined ? Number(lead_time_days) : current.lead_time_days,
        id,
      ]
    );

    return res.json({
      status: 'success',
      message: 'Data produk berhasil diperbarui.',
      data: { id },
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
}

// DELETE: Soft-delete produk (menjaga integritas riwayat transaksi)
async function deleteProduct(req, res) {
  try {
    const { id } = req.params;
    const [result] = await db.query(
      'UPDATE products SET is_active = FALSE WHERE id = ? AND is_active = TRUE',
      [id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ status: 'fail', message: 'Produk tidak ditemukan atau sudah dihapus.' });
    }

    return res.json({
      status: 'success',
      message: `Produk ${id} berhasil dinonaktifkan.`,
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
}

module.exports = {
  getAllProducts,
  getProductBatches,
  createProduct,
  updateProduct,
  deleteProduct,
};