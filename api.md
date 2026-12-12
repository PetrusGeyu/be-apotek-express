# Dokumentasi REST API — Sistem Manajemen Stok Apotek Afhiat Farma

**Tim Pengembang:** A26-CS205 (Backend Engineering)  
**Base URL:** `http://localhost:3000`  
**Format Data:** `application/json` (kecuali unggah gambar faktur menggunakan `multipart/form-data`)

---
## 0. Autentikasi & Hak Akses (JWT)

Seluruh endpoint transaksi dan pengelolaan data wajib menyertakan header berikut:
`Authorization: Bearer <token>`

### 0.1 Registrasi Akun Baru
* **Endpoint:** `POST /api/auth/register`
* **Request Body:**
```json
{
  "name": "Apoteker Petrus",
  "username": "admin",
  "password": "password123",
  "role": "ADMIN"
}

## 1. Master Produk & Pelacakan Batch (FEFO)

### 1.1 Ambil Semua Produk & Total Stok Aktif
Mengambil daftar seluruh obat/produk aktif beserta akumulasi sisa stok dari semua *batch* yang tersedia.

* **Endpoint:** `GET /api/products`
* **Response (`200 OK`):**
```json
{
  "status": "success",
  "total": 658,
  "data": [
    {
      "id": "PRD001",
      "name": "Amlodipin 5mg",
      "category": "Obat Hipertensi",
      "sell_unit": "Strip",
      "sell_price": "5000.00",
      "min_stock": 10,
      "safety_stock": 5,
      "lead_time_days": 2,
      "total_stock": "47"
    }
  ]
}
```

### 1.2 Ambil Detail Batch per Produk (Urutan FEFO)
Mengambil rincian stok per *batch* untuk satu produk tertentu, diurutkan otomatis dari tanggal kedaluwarsa paling dekat (`expiry_date ASC`).

* **Endpoint:** `GET /api/products/:id/batches`
* **Contoh URL:** `GET /api/products/PRD001/batches`
* **Response (`200 OK`):**
```json
{
  "status": "success",
  "product_id": "PRD001",
  "data": [
    {
      "id": 116,
      "batch_number": "BCH-2026A",
      "initial_qty": 20,
      "current_qty": 17,
      "unit": "Strip",
      "expiry_date": "2028-12-30T17:00:00.000Z"
    }
  ]
}
```

---

## 2. Pemrosesan Faktur Pembelian (OCR & Stok Masuk)

### 2.1 Scan & Parsing Gambar Faktur (Preview)
Memindai foto/gambar faktur pembelian menggunakan Tesseract OCR + *image preprocessing* (`sharp`), mengekstrak daftar item, dan mencocokkan nama obat dengan database produk. **Tahap ini belum menyimpan data ke database.**

* **Endpoint:** `POST /api/invoices/scan`
* **Content-Type:** `multipart/form-data`
* **Form Field:**
  * `invoice_image` *(File, Wajib)* — Gambar faktur format `.jpg`, `.jpeg`, atau `.png` (maksimal 5 MB).
* **Response (`200 OK`):**
```json
{
  "status": "success",
  "message": "Faktur berhasil dipindai. Silakan periksa & konfirmasi item sebelum disimpan.",
  "data": {
    "supplier_name": "PT. KIMIA FARMA TRADING",
    "invoice_number": "INV-2026-001",
    "invoice_date": "2026-12-06",
    "raw_text": "...",
    "items": [
      {
        "detected_name": "Amlodipin 5mg",
        "matched_product": {
          "id": "PRD001",
          "name": "Amlodipin 5mg",
          "sell_unit": "Strip",
          "buy_unit": "Box",
          "pack_content": 10,
          "sell_price": "5000.00"
        },
        "match_confidence": 92,
        "is_new_product": false,
        "quantity": 5,
        "unit": "Box",
        "buy_price": 45000,
        "expiry_date": "2029-05-01"
      }
    ]
  }
}
```

### 2.2 Konfirmasi & Simpan Faktur ke Database
Menyimpan data faktur yang telah divalidasi user di halaman *preview* ke dalam database secara transaksional. Jika `product_id` bernilai `null`, produk baru akan otomatis didaftarkan ke master produk sebelum *batch* stok ditambahkan.

* **Endpoint:** `POST /api/invoices/confirm`
* **Content-Type:** `application/json`
* **Request Body:**
```json
{
  "supplier_name": "PT. Kimia Farma Trading & Distribution",
  "invoice_number": "INV-2026-001",
  "purchase_date": "2026-12-06",
  "due_date": "2027-01-05",
  "items": [
    {
      "product_id": "PRD001",
      "batch_number": "BCH-991",
      "quantity": 5,
      "unit": "Box",
      "buy_price": 45000,
      "expiry_date": "2029-05-01"
    },
    {
      "product_id": null,
      "product_name": "Paracetamol Forte 650mg",
      "quantity": 10,
      "unit": "Box",
      "sell_unit": "Strip",
      "pack_content": 10,
      "buy_price": 25000,
      "sell_price": 3500,
      "expiry_date": "2028-10-15"
    }
  ]
}
```
* **Response (`201 Created`):**
```json
{
  "status": "success",
  "message": "Faktur pembelian berhasil disimpan & stok obat otomatis diperbarui!",
  "data": {
    "invoice_id": 1,
    "invoice_number": "INV-2026-001",
    "supplier": "PT. Kimia Farma Trading & Distribution",
    "purchase_date": "2026-12-06",
    "total_amount": 475000,
    "items_processed": 2
  }
}
```

---

## 3. Transaksi Penjualan Kasir (Algoritma FEFO)

### 3.1 Catat Transaksi Penjualan Baru
Mencatat penjualan dan memotong stok secara otomatis dari *batch* yang tanggal kedaluwarsanya paling dekat (`expiry_date ASC`). Jika stok satu *batch* tidak mencukupi, sisa kebutuhan otomatis diambil dari *batch* terdekat berikutnya.

* **Endpoint:** `POST /api/sales`
* **Content-Type:** `application/json`
* **Request Body:**
```json
{
  "items": [
    { "product_id": "PRD001", "quantity": 3 }
  ]
}
```
* **Response (`201 Created`):**
```json
{
  "status": "success",
  "message": "Transaksi penjualan berhasil dicatat menggunakan metode FEFO!",
  "data": {
    "sale_id": "TRX-1796536034658",
    "transaction_date": "2026-12-06 05:47:14",
    "grand_total": 15000,
    "allocations": [
      {
        "product_id": "PRD001",
        "product_name": "Amlodipin 5mg",
        "batch_id": 116,
        "batch_number": null,
        "expiry_date": "2028-12-30T17:00:00.000Z",
        "deducted_qty": 3,
        "subtotal": 15000
      }
    ]
  }
}
```

### 3.2 Ambil Riwayat Penjualan Terbaru
* **Endpoint:** `GET /api/sales`
* **Response (`200 OK`):**
```json
{
  "status": "success",
  "total": 50,
  "data": [
    {
      "id": "TRX-1796536034658",
      "transaction_date": "2026-12-06T05:47:14.000Z",
      "grand_total": "15000.00"
    }
  ]
}
```

---

## 4. Monitoring Inventaris & Penyesuaian Stok

### 4.1 Peringatan Stok Menipis & Mendekati Kedaluwarsa
Digunakan oleh Dashboard Frontend dan Modul Prediksi Pengadaan Obat untuk memantau item kritis.

* **Endpoint:** `GET /api/inventory/alerts`
* **Query Parameter (Opsional):** `?days=90` *(rentang hari pengecekan kedaluwarsa, default `90` hari)*
* **Response (`200 OK`):**
```json
{
  "status": "success",
  "summary": {
    "low_stock_count": 45,
    "expiring_batch_count": 3,
    "checked_window_days": 90
  },
  "data": {
    "low_stock_products": [
      {
        "id": "PRD012",
        "name": "Atorvastatin 20 mg",
        "category": "Obat Kolestrol",
        "sell_unit": "Strip",
        "min_stock": 10,
        "safety_stock": 5,
        "lead_time_days": 2,
        "current_stock": "1",
        "alert_level": "CRITICAL"
      }
    ],
    "expiring_batches": []
  }
}
```

### 4.2 Catat Stok Keluar Non-Penjualan (Rusak / Kedaluwarsa / Retur)
* **Endpoint:** `POST /api/inventory/adjustments`
* **Content-Type:** `application/json`
* **Request Body:**
```json
{
  "product_id": "PRD001",
  "batch_id": 116,
  "quantity_out": 2,
  "reason": "Kemasan rusak saat penyimpanan"
}
```
* **Response (`201 Created`):**
```json
{
  "status": "success",
  "message": "Penyesuaian stok keluar berhasil dicatat.",
  "data": {
    "adjustment_id": 1,
    "product_id": "PRD001",
    "batch_id": 116,
    "quantity_out": 2,
    "remaining_batch_qty": 15
  }
}
```