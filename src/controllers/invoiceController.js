const db = require('../config/db');
const { extractTextFromImage, parseAndMatchInvoice } = require('../services/invoiceOcrService');

/**
 * TAHAP 2A: Scan & Parse Gambar Faktur (Preview sebelum simpan ke DB)
 * POST /api/invoices/scan
 */
async function scanInvoice(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({
        status: 'fail',
        message: 'Harap unggah file gambar faktur (JPG/PNG) pada field "invoice_image".',
      });
    }

    const rawText = await extractTextFromImage(req.file.buffer);
    const parsedData = await parseAndMatchInvoice(rawText);

    return res.status(200).json({
      status: 'success',
      message: 'Faktur berhasil dipindai. Silakan periksa & konfirmasi item sebelum disimpan.',
      data: parsedData,
    });
  } catch (error) {
    console.error('Error saat scanning faktur:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Terjadi kesalahan saat memproses gambar faktur.',
      detail: error.message,
    });
  }
}

/**
 * TAHAP 2B: Konfirmasi & Simpan Faktur ke Database (Transaksional)
 * POST /api/invoices/confirm
 */
async function confirmInvoice(req, res) {
  const { supplier_name, invoice_number, invoice_date, purchase_date, due_date, items } = req.body;

  if (!invoice_number || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({
      status: 'fail',
      message: 'Nomor faktur dan minimal 1 item obat wajib diisi.',
    });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Pastikan Supplier terdaftar (atau buat baru jika belum ada)
    const cleanSupplier = (supplier_name || 'Supplier Umum').trim();
    await conn.query('INSERT IGNORE INTO suppliers (name) VALUES (?)', [cleanSupplier]);
    const [supRows] = await conn.query('SELECT id FROM suppliers WHERE name = ?', [cleanSupplier]);
    const supplierId = supRows[0].id;

    // 2. Hitung total nilai faktur & simpan ke purchase_invoices (menggunakan purchase_date)
    const totalAmount = items.reduce((sum, item) => {
      const qty = Number(item.quantity) || 0;
      const price = Number(item.buy_price) || 0;
      return sum + qty * price;
    }, 0);

    const finalPurchaseDate = purchase_date || invoice_date || new Date().toISOString().split('T')[0];

    const [invResult] = await conn.query(
      `INSERT INTO purchase_invoices (supplier_id, invoice_number, purchase_date, due_date, total_amount, status) 
       VALUES (?, ?, ?, ?, ?, 'UNPAID')`,
      [supplierId, invoice_number.trim(), finalPurchaseDate, due_date || null, totalAmount]
    );
    const purchaseInvoiceId = invResult.insertId;

    // Ambil kategori fallback jika ada produk baru
    const [catRows] = await conn.query("SELECT id FROM categories WHERE name = 'Umum / Lainnya' LIMIT 1");
    const defaultCategoryId = catRows.length > 0 ? catRows[0].id : 1;

    // 3. Proses setiap item obat langsung ke products (jika baru) & stock_batches
    for (const item of items) {
      let productId = item.product_id;
      const qty = Number(item.quantity) || 1;
      const buyPrice = Number(item.buy_price) || 0;
      const unit = (item.unit || 'Box').trim();
      const expiryDate = item.expiry_date || '2028-12-31';
      const batchNumber = item.batch_number || null;

      // Jika obat baru (belum ada product_id), daftarkan ke tabel products
      if (!productId) {
        const newId = `PRD-${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;
        const productName = (item.product_name || item.detected_name || 'Obat Baru').trim();
        const sellUnit = (item.sell_unit || unit).trim();
        const packContent = Number(item.pack_content) || 1;
        const sellPrice = Number(item.sell_price) || Math.ceil(buyPrice * 1.2);

        await conn.query(
          `INSERT INTO products (id, category_id, name, sell_unit, buy_unit, pack_content, sell_price) 
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [newId, defaultCategoryId, productName, sellUnit, unit, packContent, sellPrice]
        );
        productId = newId;
      }

      // Konversi stok masuk ke satuan jual berdasarkan pack_content
      const [prodInfo] = await conn.query(
        'SELECT sell_unit, pack_content FROM products WHERE id = ?',
        [productId]
      );
      const packContent = prodInfo.length > 0 ? Number(prodInfo[0].pack_content) || 1 : 1;
      const sellUnit = prodInfo.length > 0 ? prodInfo[0].sell_unit : unit;
      const addedStockQty = qty * packContent;

      // Tambahkan batch stok baru ke stock_batches yang terhubung dengan invoice_id
      await conn.query(
        `INSERT INTO stock_batches (invoice_id, product_id, batch_number, initial_qty, current_qty, unit, expiry_date) 
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [purchaseInvoiceId, productId, batchNumber, addedStockQty, addedStockQty, sellUnit, expiryDate]
      );
    }

    await conn.commit();

    return res.status(201).json({
      status: 'success',
      message: 'Faktur pembelian berhasil disimpan & stok obat otomatis diperbarui!',
      data: {
        invoice_id: purchaseInvoiceId,
        invoice_number: invoice_number.trim(),
        supplier: cleanSupplier,
        purchase_date: finalPurchaseDate,
        total_amount: totalAmount,
        items_processed: items.length,
      },
    });
  } catch (error) {
    await conn.rollback();
    console.error('Error saat menyimpan faktur:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Gagal menyimpan faktur ke database.',
      detail: error.message,
    });
  } finally {
    conn.release();
  }
}

module.exports = {
  scanInvoice,
  confirmInvoice,
};