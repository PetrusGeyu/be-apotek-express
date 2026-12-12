# Dokumentasi Kontrak REST API — Apotek Afhiat Farma (`be-apotek-express`)

Dokumen ini merupakan referensi kontrak resmi antara **Backend (`be-apotek-express`)**, **Frontend React**, dan **Layanan AI**.

* **Base URL Lokal:** `http://localhost:3000/api`
* **Format Data:** `application/json` (kecuali unggah gambar faktur/nota menggunakan `multipart/form-data`)

---

## 0. Autentikasi & Hak Akses (JWT)

Seluruh endpoint transaksi, analitik, dan pengelolaan master data wajib menyertakan token pada header HTTP:
```http
Authorization: Bearer <token>
```

### 0.1 Registrasi Akun Baru
* **Endpoint:** `POST /api/auth/register`
* **Akses:** Publik
* **Request Body:**
```json
{
  "name": "Apoteker Petrus",
  "username": "admin",
  "password": "password123",
  "role": "ADMIN"
}
```
*(Pilihan `role`: `ADMIN` untuk Pemilik/APJ, atau `KASIR` untuk Pengelola/Staf)*

* **Response (`201 Created`):**
```json
{
  "status": "success",
  "message": "Akun berhasil dibuat.",
  "data": {
    "id": 1,
    "name": "Apoteker Petrus",
    "username": "admin",
    "role": "ADMIN"
  }
}
```

### 0.2 Login & Dapatkan Token JWT
* **Endpoint:** `POST /api/auth/login`
* **Akses:** Publik
* **Request Body:**
```json
{
  "username": "admin",
  "password": "password123"
}
```
* **Response (`200 OK`):**
```json
{
  "status": "success",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": 1,
    "username": "admin",
    "nama_lengkap": "Apoteker Petrus",
    "role": "pemilik"
  },
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "user": {
      "id": 1,
      "username": "admin",
      "nama_lengkap": "Apoteker Petrus",
      "role": "pemilik"
    }
  }
}
```

### 0.3 Cek Profil Sesi Aktif
* **Endpoint:** `GET /api/auth/me`
* **Akses:** Token (`Bearer`)
* **Response (`200 OK`):**
```json
{
  "user": {
    "id": 1,
    "username": "admin",
    "nama_lengkap": "Apoteker Petrus",
    "role": "pemilik"
  }
}
```

---

## 1. Manajemen Master Produk & Batch FEFO

### 1.1 Ambil Daftar Produk Aktif (Paginasi & Filter)
* **Endpoint:** `GET /api/products`
* **Akses:** Publik
* **Query Parameters (Opsional):** `q` (pencarian ID/nama), `kategori`, `page` (default `1`), `limit` (default `10`).
* **Response (`200 OK`):**
```json
{
  "status": "success",
  "total": 659,
  "data": [
    {
      "id_produk": "PRD001",
      "nama_produk": "Amlodipin 5mg",
      "kategori": "Obat Tekanan",
      "satuan": "Strip",
      "satuan_beli": "Box",
      "isi_per_kemasan": 10,
      "harga_jual": 5000,
      "stok_minimum": 10,
      "stok_saat_ini": 55,
      "is_low_stock": 0
    }
  ],
  "meta": {
    "total": 659,
    "page": 1,
    "limit": 10,
    "total_pages": 66
  },
  "kategori": [
    { "kategori": "Obat Tekanan", "n": 24 }
  ]
}
```

### 1.2 Rincian Batch Stok Produk (Urutan FEFO)
* **Endpoint:** `GET /api/products/:id/batches`
* **Akses:** Publik
* **Response (`200 OK`):**
```json
{
  "status": "success",
  "product_id": "PRD001",
  "data": [
    {
      "id": 12,
      "batch_number": "BATCH-2026A",
      "initial_qty": 100,
      "current_qty": 30,
      "unit": "Strip",
      "expiry_date": "2027-04-15"
    },
    {
      "id": 18,
      "batch_number": "BATCH-2026B",
      "initial_qty": 50,
      "current_qty": 25,
      "unit": "Strip",
      "expiry_date": "2028-01-10"
    }
  ]
}
```

### 1.3 Tambah Produk Baru
* **Endpoint:** `POST /api/products`
* **Akses:** Token (`ADMIN`)
* **Request Body:**
```json
{
  "id_produk": "PRD659",
  "nama_produk": "Paracetamol Forte 650mg",
  "kategori": "Umum / Lainnya",
  "satuan": "Strip",
  "satuan_beli": "Box",
  "isi_per_kemasan": 10,
  "harga_jual": 3500,
  "stok_minimum": 10,
  "stok_saat_ini": 100
}
```

### 1.4 Perbarui Data Produk
* **Endpoint:** `PUT /api/products/:id`
* **Akses:** Token (`ADMIN`)
* **Request Body:** Field yang ingin diubah (misal: `nama_produk`, `kategori`, `harga_jual`, `stok_minimum`, `satuan_beli`, `isi_per_kemasan`).

### 1.5 Nonaktifkan Produk (Soft-Delete)
* **Endpoint:** `DELETE /api/products/:id`
* **Akses:** Token (`ADMIN`)
* **Keterangan:** Mengubah `is_active = FALSE` agar riwayat transaksi lama tetap utuh.

---

## 2. Manajemen Master Supplier (PBF)

### 2.1 Ambil Daftar Supplier & Statistik Pengiriman
* **Endpoint:** `GET /api/suppliers`
* **Akses:** Token (`Bearer`)
* **Response (`200 OK`):**
```json
{
  "data": [
    {
      "id": 1,
      "nama_supplier": "PT. Marga",
      "kontak": "0812-3456-7890",
      "alamat": "Jl. Tjilik Riwut Km. 2, Palangka Raya",
      "lead_time_hari": 2,
      "jumlah_pengiriman": 14
    }
  ],
  "meta": {
    "total": 5,
    "rata_rata_lead_time": 2.4,
    "total_pengiriman": 42
  }
}
```

### 2.2 CRUD Supplier (`ADMIN`)
* **Tambah:** `POST /api/suppliers` — Body: `{ "nama_supplier": "PT. Kimia Farma Trading", "kontak": "...", "alamat": "...", "lead_time_hari": 2 }`
* **Ubah:** `PUT /api/suppliers/:id`
* **Hapus:** `DELETE /api/suppliers/:id`

---

## 3. Stok Masuk & Scan Faktur / Nota OCR

### 3.1 Scan Foto Faktur / Nota Pembelian (OCR)
* **Endpoint:** `POST /api/stock/scan-nota` (atau `POST /api/invoices/scan`)
* **Akses:** Token (`Bearer`)
* **Content-Type:** `multipart/form-data` (field file gambar) atau `application/json` (`{ "image_data": "data:image/jpeg;base64,..." }`)
* **Response (`200 OK`):**
```json
{
  "status": "ok",
  "source": "tesseract_ocr",
  "message": "Terbaca OCR: Amlodipin 5mg (88% cocok) — silakan periksa sebelum simpan",
  "detected": {
    "id_produk": "PRD001",
    "nama_produk": "Amlodipin 5mg",
    "supplier_id": 1,
    "nama_supplier": "PT. Marga",
    "jumlah_kemasan": 5,
    "satuan_beli": "Box",
    "isi_per_kemasan": 10,
    "satuan": "Strip",
    "tanggal_pencatatan": "2026-12-13",
    "tanggal_kedaluwarsa": "2028-10-15"
  }
}
```

### 3.2 Simpan Stok Masuk ke Batch FEFO
* **Endpoint:** `POST /api/stock/masuk`
* **Akses:** Token (`Bearer`)
* **Request Body:**
```json
{
  "tanggal_pencatatan": "2026-12-13",
  "nama_supplier": "PT. Marga",
  "id_produk": "PRD001",
  "jumlah_masuk": 50,
  "satuan": "Strip",
  "tanggal_kedaluwarsa": "2028-10-15"
}
```
* **Response (`201 Created`):** Menyimpan faktur baru dan menambahkan *batch* stok baru di tabel `stock_batches`.

### 3.3 Konfirmasi Faktur Multi-Item (Standar API)
* **Endpoint:** `POST /api/invoices/confirm`
* **Akses:** Token (`Bearer`)
* **Request Body:**
```json
{
  "supplier_name": "PT. Bina San Prima",
  "invoice_number": "INV-2026-0091",
  "purchase_date": "2026-12-13",
  "items": [
    {
      "product_id": "PRD001",
      "quantity": 100,
      "unit": "Strip",
      "buy_price": 4200,
      "expiry_date": "2028-08-01"
    }
  ]
}
```

---

## 4. Transaksi Kasir & Stok Keluar (FEFO)

### 4.1 Catat Stok Keluar / Penjualan (Adapter FE)
* **Endpoint:** `POST /api/stock/keluar`
* **Akses:** Token (`Bearer`)
* **Keterangan:** Otomatis memotong saldo dari *batch* dengan `expiry_date` paling awal (**FEFO**) di dalam transaksi atomik SQL (`FOR UPDATE`).
* **Request Body:**
```json
{
  "tanggal_pencatatan": "2026-12-13",
  "id_produk": "PRD001",
  "jumlah_keluar": 5,
  "alasan_keluar": "penjualan",
  "keterangan_keluar": "Penjualan kasir tunai"
}
```
*(Nilai `alasan_keluar`: `penjualan`, `kedaluwarsa`, `rusak`, atau `penyesuaian`)*

### 4.2 Transaksi Kasir Multi-Item (Standar API)
* **Endpoint:** `POST /api/sales`
* **Akses:** Token (`Bearer`)
* **Request Body:**
```json
{
  "items": [
    { "product_id": "PRD001", "quantity": 4 },
    { "product_id": "PRD002", "quantity": 2 }
  ]
}
```
* **Response (`201 Created`):** Mengembalikan `sale_id`, `grand_total`, serta rincian `allocations` (*batch* mana saja yang terpotong).

---

## 5. Dasbor, Alert Inventaris, Riwayat & Saran Order

### 5.1 Data Lengkap Dasbor Utama
* **Endpoint:** `GET /api/dashboard?days=7` (mendukung `days=7` atau `days=30`)
* **Akses:** Token (`Bearer`)
* **Response (`200 OK`):** Mengembalikan objek `kpi`, `sales_trend`, `low_stock`, `insight_penjualan` (distribusi kategori & Top 3 produk), serta `rekomendasi_ai`.

### 5.2 Monitoring Alert Stok & Kedaluwarsa
* **Endpoint:** `GET /api/inventory/alerts`
* **Akses:** Token (`Bearer`)
* **Response (`200 OK`):** Mengembalikan daftar `low_stock_products` dan `near_expiry_batches`.

### 5.3 Riwayat Mutasi Stok & Unduh CSV
* **Daftar Mutasi:** `GET /api/history?jenis=semua&q=&page=1&limit=20` (Token `Bearer`)
* **Ekspor CSV:** `GET /api/history/export.csv` (Token `Bearer` — mengunduh file `riwayat-stok-afhiat-farma.csv`)

### 5.4 Rekomendasi Pengadaan (Saran Order)
* **Ambil Saran Order:** `GET /api/procurement` (Token `Bearer`)
* **Refresh Kalkulasi:** `POST /api/procurement/refresh` (Token `Bearer`)

---

## 6. Pengujian Visual via Browser (`test-dashboard.html`)

Selain menggunakan `curl`, Postman, atau antarmuka **Frontend React (`http://127.0.0.1:5173`)**, repositori ini menyediakan halaman pengujian mandiri **`test-dashboard.html`**.

1. Pastikan server Express berjalan di `http://localhost:3000`.
2. Buka `test-dashboard.html` di browser (disarankan melalui ekstensi **Live Server**).
3. Gunakan panel sebelah kiri untuk menguji endpoint (`GET`, unggah foto faktur, konfirmasi faktur, hingga transaksi kasir FEFO) dan pantau respons JSON pada panel sebelah kanan.