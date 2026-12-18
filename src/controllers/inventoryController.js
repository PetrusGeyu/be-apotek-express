const db = require('../config/db');

/**
 * Mengambil ringkasan peringatan stok menipis (Low Stock) & mendekati kedaluwarsa (Near Expiry)
 * GET /api/inventory/alerts?days=90
 */
async function getInventoryAlerts(req, res) {
  try {
    const daysThreshold = parseInt(req.query.days, 10) || 90;

    // 1. Produk dengan stok menipis (total_stock <= min_stock atau <= safety_stock)
    const [lowStockRows] = await db.query(`
      SELECT 
        p.id,
        p.name,
        c.name AS category,
        p.sell_unit,
        p.min_stock,
        p.safety_stock,
        p.lead_time_days,
        COALESCE(SUM(sb.current_qty), 0) AS current_stock,
        CASE 
          WHEN COALESCE(SUM(sb.current_qty), 0) = 0 THEN 'OUT_OF_STOCK'
          WHEN COALESCE(SUM(sb.current_qty), 0) <= p.safety_stock THEN 'CRITICAL'
          ELSE 'LOW'
        END AS alert_level
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN stock_batches sb ON p.id = sb.product_id AND sb.current_qty > 0
      WHERE p.is_active = TRUE
      GROUP BY
        p.id, p.name, c.name, p.sell_unit, p.min_stock, p.safety_stock, p.lead_time_days
      HAVING current_stock <= p.min_stock
      ORDER BY current_stock ASC
    `);

    // 2. Batch obat yang sudah kedaluwarsa atau akan kedaluwarsa dalam X hari ke depan
    const [expiringBatches] = await db.query(
      `SELECT 
        sb.id AS batch_id,
        sb.product_id,
        p.name AS product_name,
        sb.batch_number,
        sb.current_qty,
        sb.unit,
        sb.expiry_date,
        DATEDIFF(sb.expiry_date, CURDATE()) AS days_until_expiry,
        CASE 
          WHEN sb.expiry_date < CURDATE() THEN 'EXPIRED'
          WHEN DATEDIFF(sb.expiry_date, CURDATE()) <= 30 THEN 'CRITICAL_EXPIRY'
          ELSE 'NEAR_EXPIRY'
        END AS expiry_status
      FROM stock_batches sb
      JOIN products p ON sb.product_id = p.id
      WHERE sb.current_qty > 0 
        AND sb.expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
      ORDER BY sb.expiry_date ASC`,
      [daysThreshold]
    );

    return res.json({
      status: 'success',
      summary: {
        low_stock_count: lowStockRows.length,
        expiring_batch_count: expiringBatches.length,
        checked_window_days: daysThreshold,
      },
      data: {
        low_stock_products: lowStockRows,
        expiring_batches: expiringBatches,
      },
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
}

/**
 * Mencatat stok keluar non-penjualan (rusak, kedaluwarsa, hilang, retur)
 * POST /api/inventory/adjustments
 */
async function createStockAdjustment(req, res) {
  const { product_id, batch_id, quantity_out, reason, recorded_date } = req.body;
  const qty = Number(quantity_out) || 0;

  if (!product_id || qty <= 0 || !reason) {
    return res.status(400).json({
      status: 'fail',
      message: 'product_id, quantity_out (> 0), dan reason wajib diisi.',
    });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // Pilih batch spesifik jika dikirim, atau otomatis batch dengan expiry_date terdekat (FEFO)
    let targetBatch;
    if (batch_id) {
      const [rows] = await conn.query(
        'SELECT id, current_qty, unit, expiry_date FROM stock_batches WHERE id = ? AND product_id = ? FOR UPDATE',
        [batch_id, product_id]
      );
      if (rows.length === 0) throw new Error('Batch tidak ditemukan untuk produk tersebut.');
      targetBatch = rows[0];
    } else {
      const [rows] = await conn.query(
        `SELECT id, current_qty, unit, expiry_date 
         FROM stock_batches 
         WHERE product_id = ? AND current_qty >= ? 
         ORDER BY expiry_date ASC LIMIT 1 FOR UPDATE`,
        [product_id, qty]
      );
      if (rows.length === 0) throw new Error('Tidak ada batch tunggal dengan stok mencukupi untuk penyesuaian ini.');
      targetBatch = rows[0];
    }

    if (Number(targetBatch.current_qty) < qty) {
      throw new Error(`Stok batch (${targetBatch.current_qty}) kurang dari jumlah penyesuaian (${qty}).`);
    }

    // Potong stok pada batch tersebut
    await conn.query(
      'UPDATE stock_batches SET current_qty = current_qty - ? WHERE id = ?',
      [qty, targetBatch.id]
    );

    const adjDate = recorded_date || new Date().toISOString().split('T')[0];

    // Catat riwayat ke tabel stock_adjustments
    const [result] = await conn.query(
      `INSERT INTO stock_adjustments (product_id, batch_id, recorded_date, quantity_out, unit, expiry_date, reason) 
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [product_id, targetBatch.id, adjDate, qty, targetBatch.unit, targetBatch.expiry_date, reason.trim()]
    );

    await conn.commit();

    return res.status(201).json({
      status: 'success',
      message: 'Penyesuaian stok keluar berhasil dicatat.',
      data: {
        adjustment_id: result.insertId,
        product_id,
        batch_id: targetBatch.id,
        quantity_out: qty,
        remaining_batch_qty: Number(targetBatch.current_qty) - qty,
      },
    });
  } catch (error) {
    await conn.rollback();
    return res.status(400).json({ status: 'fail', message: error.message });
  } finally {
    conn.release();
  }
}

module.exports = { getInventoryAlerts, createStockAdjustment };