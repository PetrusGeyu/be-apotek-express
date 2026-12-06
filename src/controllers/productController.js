const db = require('../config/db');

// Ambil semua produk beserta total sisa stok aktif
const getAllProducts = async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT 
        p.id, 
        p.name, 
        c.name AS category,
        p.sell_unit,
        p.sell_price,
        p.min_stock,
        p.safety_stock,
        p.lead_time_days,
        COALESCE(SUM(sb.current_qty), 0) AS total_stock
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN stock_batches sb ON p.id = sb.product_id
      WHERE p.is_active = TRUE
      GROUP BY p.id
      ORDER BY p.id ASC
    `);

    res.json({
      status: 'success',
      total: rows.length,
      data: rows,
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
};

// Ambil detail batch per produk diurutkan berdasarkan tanggal kedaluwarsa terdekat (FEFO)
const getProductBatches = async (req, res) => {
  try {
    const { id } = req.params;
    const [batches] = await db.query(
      `SELECT id, batch_number, initial_qty, current_qty, unit, expiry_date 
       FROM stock_batches 
       WHERE product_id = ? AND current_qty > 0 
       ORDER BY expiry_date ASC`,
      [id]
    );

    res.json({
      status: 'success',
      product_id: id,
      data: batches,
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
};

module.exports = { getAllProducts, getProductBatches };