const db = require('../config/db');

// GET /api/sales — Ambil daftar riwayat transaksi penjualan
async function getSales(req, res) {
  try {
    const [rows] = await db.query(`
      SELECT 
        s.id AS sale_id,
        s.transaction_date,
        s.grand_total,
        COUNT(si.id) AS total_items
      FROM sales s
      LEFT JOIN sale_items si ON s.id = si.sale_id
      GROUP BY s.id, s.transaction_date, s.grand_total
      ORDER BY s.transaction_date DESC
      LIMIT 100
    `);

    return res.json({
      status: 'success',
      total: rows.length,
      data: rows,
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
}

// POST /api/sales — Catat transaksi penjualan kasir dengan pemotongan stok FEFO
async function createSale(req, res) {
  const { items } = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({
      status: 'fail',
      message: 'Daftar item penjualan (items) tidak boleh kosong.',
    });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const saleId = `TRX-${Date.now()}`;
    let grandTotal = 0;
    const allocatedDetails = [];

    await conn.query(
      'INSERT INTO sales (id, transaction_date, grand_total) VALUES (?, NOW(), 0)',
      [saleId]
    );

    for (const item of items) {
      const productId = String(item.product_id || '').trim().toUpperCase();
      const qtyNeeded = Number(item.quantity);

      if (!productId || !Number.isFinite(qtyNeeded) || qtyNeeded <= 0) {
        throw new Error('Setiap item harus memiliki product_id dan quantity > 0.');
      }

      const [prodRows] = await conn.query(
        'SELECT id, name, sell_price FROM products WHERE id = ? AND is_active = TRUE',
        [productId]
      );
      if (prodRows.length === 0) {
        throw new Error(`Produk ${productId} tidak ditemukan.`);
      }
      const product = prodRows[0];

      // Ambil batch stok diurutkan dari kedaluwarsa paling awal (FEFO)
      const [batches] = await conn.query(
        `SELECT id, batch_number, current_qty, expiry_date
         FROM stock_batches
         WHERE product_id = ? AND current_qty > 0
         ORDER BY expiry_date ASC
         FOR UPDATE`,
        [productId]
      );

      const totalAvailable = batches.reduce((sum, b) => sum + Number(b.current_qty), 0);
      if (totalAvailable < qtyNeeded) {
        throw new Error(
          `Stok ${product.name} (${productId}) tidak mencukupi. Tersedia: ${totalAvailable}, diminta: ${qtyNeeded}.`
        );
      }

      let remaining = qtyNeeded;
      for (const batch of batches) {
        if (remaining <= 0) break;

        const take = Math.min(Number(batch.current_qty), remaining);
        const subtotal = take * Number(product.sell_price);
        grandTotal += subtotal;

        await conn.query(
          'UPDATE stock_batches SET current_qty = current_qty - ? WHERE id = ?',
          [take, batch.id]
        );

        await conn.query(
          `INSERT INTO sale_items (sale_id, product_id, batch_id, quantity, unit_price, subtotal)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [saleId, productId, batch.id, take, product.sell_price, subtotal]
        );

        allocatedDetails.push({
          product_id: productId,
          product_name: product.name,
          batch_id: batch.id,
          expiry_date: batch.expiry_date,
          quantity_deducted: take,
          subtotal,
        });

        remaining -= take;
      }
    }

    await conn.query('UPDATE sales SET grand_total = ? WHERE id = ?', [grandTotal, saleId]);
    await conn.commit();

    return res.status(201).json({
      status: 'success',
      message: 'Transaksi penjualan berhasil dicatat menggunakan metode FEFO.',
      data: {
        sale_id: saleId,
        grand_total: grandTotal,
        allocations: allocatedDetails,
      },
    });
  } catch (error) {
    await conn.rollback();
    return res.status(400).json({ status: 'fail', message: error.message });
  } finally {
    conn.release();
  }
}

module.exports = {
  getSales,
  createSale,
};