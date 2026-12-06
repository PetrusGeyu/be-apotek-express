const db = require('../config/db');

/**
 * Mencatat transaksi penjualan & mengurangi stok otomatis dengan metode FEFO
 * POST /api/sales
 */
async function createSale(req, res) {
  const { items, transaction_date } = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({
      status: 'fail',
      message: 'Minimal 1 item penjualan wajib diisi.',
    });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const saleId = `TRX-${Date.now()}`;
    const trxDate = transaction_date || new Date().toISOString().slice(0, 19).replace('T', ' ');
    let grandTotal = 0;

    // 1. Buat header transaksi terlebih dahulu
    await conn.query(
      'INSERT INTO sales (id, transaction_date, grand_total) VALUES (?, ?, 0)',
      [saleId, trxDate]
    );

    const processedBatches = [];

    // 2. Proses tiap item dengan alokasi stok FEFO (expiry_date ASC)
    for (const item of items) {
      const { product_id, quantity } = item;
      let remainingQty = Number(quantity) || 0;

      if (!product_id || remainingQty <= 0) {
        throw new Error(`Data item tidak valid untuk product_id: ${product_id}`);
      }

      // Ambil info harga & satuan produk
      const [prodRows] = await conn.query(
        'SELECT name, sell_unit, sell_price FROM products WHERE id = ? AND is_active = TRUE',
        [product_id]
      );
      if (prodRows.length === 0) {
        throw new Error(`Produk ${product_id} tidak ditemukan atau tidak aktif.`);
      }

      const product = prodRows[0];
      const unitPrice = item.unit_price !== undefined ? Number(item.unit_price) : Number(product.sell_price);

      // Ambil batch yang masih memiliki stok, urutkan dari kedaluwarsa tercepat (FEFO)
      // Gunakan FOR UPDATE agar aman dari race condition saat transaksi bersamaan
      const [batches] = await conn.query(
        `SELECT id, batch_number, current_qty, expiry_date 
         FROM stock_batches 
         WHERE product_id = ? AND current_qty > 0 
         ORDER BY expiry_date ASC, id ASC 
         FOR UPDATE`,
        [product_id]
      );

      const totalAvailable = batches.reduce((sum, b) => sum + Number(b.current_qty), 0);
      if (totalAvailable < remainingQty) {
        throw new Error(
          `Stok ${product.name} (${product_id}) tidak mencukupi. Tersedia: ${totalAvailable}, diminta: ${remainingQty}`
        );
      }

      // Potong stok batch demi batch sampai kebutuhan terpenuhi
      for (const batch of batches) {
        if (remainingQty <= 0) break;

        const deductQty = Math.min(Number(batch.current_qty), remainingQty);
        const subtotal = deductQty * unitPrice;
        grandTotal += subtotal;

        // Kurangi stok di batch ini
        await conn.query(
          'UPDATE stock_batches SET current_qty = current_qty - ? WHERE id = ?',
          [deductQty, batch.id]
        );

        // Catat detail item penjualan beserta batch_id yang terpotong
        await conn.query(
          `INSERT INTO sale_items (sale_id, product_id, batch_id, quantity, unit, unit_price, subtotal) 
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [saleId, product_id, batch.id, deductQty, product.sell_unit, unitPrice, subtotal]
        );

        processedBatches.push({
          product_id,
          product_name: product.name,
          batch_id: batch.id,
          batch_number: batch.batch_number,
          expiry_date: batch.expiry_date,
          deducted_qty: deductQty,
          subtotal,
        });

        remainingQty -= deductQty;
      }
    }

    // 3. Perbarui grand_total pada tabel sales
    await conn.query('UPDATE sales SET grand_total = ? WHERE id = ?', [grandTotal, saleId]);

    await conn.commit();

    return res.status(201).json({
      status: 'success',
      message: 'Transaksi penjualan berhasil dicatat menggunakan metode FEFO!',
      data: {
        sale_id: saleId,
        transaction_date: trxDate,
        grand_total: grandTotal,
        allocations: processedBatches,
      },
    });
  } catch (error) {
    await conn.rollback();
    return res.status(400).json({
      status: 'fail',
      message: error.message,
    });
  } finally {
    conn.release();
  }
}

/**
 * Mengambil riwayat transaksi penjualan terbaru
 * GET /api/sales
 */
async function getAllSales(req, res) {
  try {
    const [rows] = await db.query(
      'SELECT id, transaction_date, grand_total FROM sales ORDER BY transaction_date DESC LIMIT 50'
    );
    return res.json({ status: 'success', total: rows.length, data: rows });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message });
  }
}

module.exports = { createSale, getAllSales };