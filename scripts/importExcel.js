const xlsx = require('xlsx');
const db = require('../src/config/db');

function cleanStr(val) {
  if (val === undefined || val === null) return '';
  return String(val).trim();
}

function formatDate(dateVal) {
  if (!dateVal) return null;
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return null;
  const iso = d.toISOString().split('T')[0];
  return iso === '1970-01-01' ? null : iso;
}

async function importData() {
  const conn = await db.getConnection();
  try {
    console.log('Membaca Dataset Apotek Afhiat Farma.xlsx...');
    const workbook = xlsx.readFile('./Dataset Apotek Afhiat Farma.xlsx');

    const produkData = xlsx.utils.sheet_to_json(workbook.Sheets['data_produk'], { defval: '' });
    const stokData = xlsx.utils.sheet_to_json(workbook.Sheets['data_stok'], { cellDates: true, defval: '' });
    const penjualanData = xlsx.utils.sheet_to_json(workbook.Sheets['data_penjualan'], { cellDates: true, defval: '' });
    const stokKeluarData = xlsx.utils.sheet_to_json(workbook.Sheets['data_stok_keluar'], { cellDates: true, defval: '' });

    await conn.beginTransaction();

    // 1. Insert Categories
    const validProduk = produkData.filter((p) => cleanStr(p.IDProduk) && cleanStr(p.Kategori));
    const categories = [...new Set([...validProduk.map((p) => cleanStr(p.Kategori)), 'Umum / Lainnya'])];

    for (const name of categories) {
      await conn.query('INSERT IGNORE INTO categories (name) VALUES (?)', [name]);
    }
    const [catRows] = await conn.query('SELECT id, name FROM categories');
    const categoryMap = Object.fromEntries(catRows.map((r) => [r.name, r.id]));
    const fallbackCategoryId = categoryMap['Umum / Lainnya'] || catRows[0].id;
    console.log(`✔ ${categories.length} kategori masuk (Fallback ID: ${fallbackCategoryId}).`);

    // 2. Insert Products utama
    const registeredProductIds = new Set();
    for (const p of validProduk) {
      const id = cleanStr(p.IDProduk);
      const cleanPrice = typeof p.HargaJual === 'number' ? p.HargaJual : 0;
      await conn.query(
        `INSERT IGNORE INTO products 
        (id, category_id, name, sell_unit, buy_unit, pack_content, sell_price) 
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          categoryMap[cleanStr(p.Kategori)] || fallbackCategoryId,
          cleanStr(p.NamaProduk),
          cleanStr(p.Satuan) || 'Pcs',
          cleanStr(p.SatuanBeli) || 'Box',
          Number(p.IsiPerKemasan) || 1,
          cleanPrice,
        ]
      );
      registeredProductIds.add(id);
    }

    // Helper: Daftarkan produk jika belum ada (tanpa IGNORE agar ketahuan jika gagal)
    async function ensureProductExists(id, name, unit, price = 0) {
      if (registeredProductIds.has(id)) return;
      const [existing] = await conn.query('SELECT id FROM products WHERE id = ?', [id]);
      if (existing.length === 0) {
        await conn.query(
          `INSERT INTO products 
          (id, category_id, name, sell_unit, buy_unit, pack_content, sell_price) 
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [id, fallbackCategoryId, name || `Produk ${id}`, unit || 'Pcs', 'Box', 1, price]
        );
      }
      registeredProductIds.add(id);
    }
    console.log(`✔ ${validProduk.length} produk utama masuk.`);

    // 3. Insert Suppliers & Stock Batches
    const validStok = stokData.filter((s) => cleanStr(s.IDProduk) && cleanStr(s.Supplier));
    const suppliers = [...new Set(validStok.map((s) => cleanStr(s.Supplier)))];

    for (const name of suppliers) {
      await conn.query('INSERT IGNORE INTO suppliers (name) VALUES (?)', [name]);
    }

    for (const s of validStok) {
      const prodId = cleanStr(s.IDProduk);
      const unit = cleanStr(s.Satuan) || 'Pcs';
      await ensureProductExists(prodId, cleanStr(s.NamaProduk), unit);

      const qty = Number(s.JumlahMasuk) || 0;
      const expDate = formatDate(s.TanggalKedaluwarsa) || '2028-12-31';
      await conn.query(
        `INSERT INTO stock_batches (product_id, initial_qty, current_qty, unit, expiry_date) 
         VALUES (?, ?, ?, ?, ?)`,
        [prodId, qty, qty, unit, expDate]
      );
    }
    console.log(`✔ ${suppliers.length} supplier & ${validStok.length} batch stok masuk.`);

    // 4. Insert Sales & Sale Items
    const validPenjualan = penjualanData.filter((t) => cleanStr(t.IDTransaksi) && cleanStr(t.IDProduk));
    for (const trx of validPenjualan) {
      const trxId = cleanStr(trx.IDTransaksi);
      const prodId = cleanStr(trx.IDProduk);
      const unit = cleanStr(trx.Satuan) || 'Pcs';
      const unitPrice = Number(trx.HargaSatuan) || 0;
      await ensureProductExists(prodId, cleanStr(trx.NamaProduk), unit, unitPrice);

      const tgl = formatDate(trx.Tanggal) || '2026-09-15';
      const total = Number(trx.TotalPenjualan) || 0;

      await conn.query(
        'INSERT IGNORE INTO sales (id, transaction_date, grand_total) VALUES (?, ?, ?)',
        [trxId, tgl, total]
      );

      await conn.query(
        `INSERT INTO sale_items (sale_id, product_id, quantity, unit, unit_price, subtotal) 
         VALUES (?, ?, ?, ?, ?, ?)`,
        [trxId, prodId, Number(trx.JumlahTerjual) || 1, unit, unitPrice, total]
      );
    }
    console.log(`✔ ${validPenjualan.length} transaksi penjualan masuk.`);

    // 5. Insert Stock Adjustments
    const validKeluar = stokKeluarData.filter((a) => cleanStr(a.IDProduk));
    for (const adj of validKeluar) {
      const prodId = cleanStr(adj.IDProduk);
      const unit = cleanStr(adj.Satuan) || 'Pcs';
      await ensureProductExists(prodId, cleanStr(adj.NamaProduk), unit);

      await conn.query(
        `INSERT INTO stock_adjustments 
        (product_id, recorded_date, quantity_out, unit, expiry_date, reason) 
        VALUES (?, ?, ?, ?, ?, ?)`,
        [
          prodId,
          formatDate(adj.TanggalPencatatan) || '2026-11-05',
          Number(adj.JumlahKeluar) || 0,
          unit,
          formatDate(adj.TanggalKedaluwarsa),
          cleanStr(adj['Keterangan Keluar']) || 'Stok keluar',
        ]
      );
    }
    console.log(`✔ ${validKeluar.length} data stok keluar masuk.`);

    await conn.commit();
    console.log(`🎉 Semua dataset berhasil dimigrasi! Total produk terdaftar: ${registeredProductIds.size}`);
  } catch (err) {
    await conn.rollback();
    console.error('❌ Migrasi gagal:', err);
  } finally {
    conn.release();
    process.exit();
  }
}

importData();