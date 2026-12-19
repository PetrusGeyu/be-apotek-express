# Dokumentasi Kontrak REST API — Sistem Manajemen Stok Apotek Afhiat Farma

* **Base URL Produksi:** `https://be-apotek-express.vercel.app` *(tanpa `/` di akhir)*
* **Base URL Lokal:** `http://localhost:3000`
* **Format Data:** `application/json` *(kecuali endpoint unggah gambar faktur/nota yang menggunakan `multipart/form-data`)*
* **Autentikasi:** `Authorization: Bearer <token>` *(token JWT berlaku 24 jam)*

---

## 0. Health Check & Autentikasi (`/api/auth`)

### 0.1 Health Check Server
* **Endpoint:** `GET /` (Publik)
* **Response (`200 OK`):**
  ```json
  {
    "message": "API Apotek Afhiat Farma berjalan!"
  }
  ```

### 0.2 Registrasi Akun Baru
* **Endpoint:** `POST /api/auth/register` *(catatan: disarankan dibatasi/dikunci untuk lingkungan produksi)*
* **Request Body:**
  ```json
  {
    "name": "Apoteker Petrus",
    "username": "apoteker_baru",
    "password": "<PASSWORD>",
    "role": "ADMIN"
  }
  ```
  *(Role tersedia: `ADMIN` atau `KASIR`)*

### 0.3 Login & Ambil Token JWT
* **Endpoint:** `POST /api/auth/login` (Publik)
* **Request Body:**
  ```json
  {
    "username": "<USERNAME>",
    "password": "<PASSWORD>"
  }
  ```
* **Response (`200 OK`):** Mengembalikan `token` dan `user` di *root* (untuk kompatibilitas `AuthContext.jsx` Frontend) sekaligus di dalam `data`.
  ```json
  {
    "status": "success",
    "token": "<JWT_TOKEN>",
    "user": {
      "id": 1,
      "username": "admin",
      "nama_lengkap": "Apoteker Petrus",
      "role": "pemilik"
    },
    "data": {
      "token": "<JWT_TOKEN>",
      "user": {
        "id": 1,
        "username": "admin",
        "nama_lengkap": "Apoteker Petrus",
        "role": "pemilik"
      }
    }
  }
  ```

### 0.4 Cek Sesi Aktif
* **Endpoint:** `GET /api/auth/me` *(Wajib JWT — `verifyToken`)*
* **Fungsi:** Memvalidasi token di `localStorage` Frontend saat halaman dimuat ulang.

### 0.5 Logout
* **Endpoint:** `POST /api/auth/logout`
* **Response (`200 OK`):** `{ "status": "ok" }` *(penghapusan token dilakukan di sisi klien)*.

---

## 1. Dasbor Ringkasan (`/api/dashboard`)

### 1.1 Data KPI, Tren Penjualan & Peringatan
* **Endpoint:** `GET /api/dashboard` *(Wajib JWT — `verifyToken`)*
* **Query Parameter (Opsional):** `days=7` atau `days=30`
* **Properti Utama Response (`200 OK`):**
  * `kpi` (ringkasan angka inventaris & penjualan)
  * `sales_trend`, `sales_trend_7d`, `sales_trend_30d`
  * `low_stock` (daftar produk di bawah batas minimum)
  * `insight_penjualan`
  * `rekomendasi_ai` (ringkasan 5 item teratas)

---

## 2. Master Produk & Pelacakan Batch FEFO (`/api/products`)

### 2.1 Ambil Semua Produk & Total Stok Aktif
* **Endpoint:** `GET /api/products` (Publik — adapter Frontend)

### 2.2 Ambil Detail Batch per Produk (Urutan FEFO)
* **Endpoint:** `GET /api/products/:id/batches` (Publik)
* **Contoh:** `GET /api/products/PRD001/batches`
* **Response (`200 OK`):** Mengembalikan batch dengan `current_qty > 0` terurut berdasarkan `expiry_date ASC`.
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

### 2.3 CRUD Master Produk (Khusus `ADMIN`)
Seluruh endpoint mutasi wajib header `Authorization: Bearer <token>` dengan role `ADMIN` (`verifyToken`, `requireAdmin`).

* **Tambah Produk:** `POST /api/products`
* **Ubah Produk:** `PUT /api/products/:id`
* **Hapus Produk (Soft Delete):** `DELETE /api/products/:id` *(mengubah `is_active = FALSE` tanpa menghapus histori transaksi lama)*

---

## 3. Master Supplier / PBF (`/api/suppliers`)

### 3.1 Daftar Supplier
* **Endpoint:** `GET /api/suppliers` *(Wajib JWT — `verifyToken`)*
* **Response (`200 OK`):** Mengembalikan `{ data, meta }` berisi daftar supplier (kolom `name`, `contact`, `address`, `lead_time_days`).

### 3.2 Tambah Supplier
* **Endpoint:** `POST /api/suppliers` *(Wajib JWT + `ADMIN`)*
* **Request Body:**
  ```json
  {
    "nama_supplier": "PT. Kimia Farma Trading",
    "kontak": "0812xxxxxxxx",
    "alamat": "Jl. Contoh No. 1",
    "lead_time_hari": 2
  }
  ```
* **Response (`201 Created`):**
  ```json
  {
    "message": "Supplier berhasil ditambahkan.",
    "data": {
      "id": 30,
      "nama_supplier": "PT. Kimia Farma Trading",
      "kontak": "0812xxxxxxxx",
      "alamat": "Jl. Contoh No. 1",
      "lead_time_hari": 2
    }
  }
  ```

### 3.3 Ubah Supplier
* **Endpoint:** `PUT /api/suppliers/:id` *(Wajib JWT + `ADMIN`)*
* **Request Body:** Field parsial yang diperbarui (`nama_supplier`, `kontak`, `alamat`, `lead_time_hari`).
* **Response (`200 OK`):** `{ "message": "Supplier berhasil diperbarui." }`

### 3.4 Hapus Supplier
* **Endpoint:** `DELETE /api/suppliers/:id` *(Wajib JWT + `ADMIN`)*
* **Response (`200 OK`):** `{ "message": "Supplier berhasil dihapus." }`
* **Response (`409 Conflict`):** `{ "message": "Supplier sudah dipakai di riwayat faktur sehingga tidak dapat dihapus." }`

---

## 4. Stok Masuk, Scan Nota OCR & Stok Keluar FEFO — Adapter FE (`/api/stock`)

> Seluruh endpoint `/api/stock/*` wajib header `Authorization: Bearer <token>` (`verifyToken`). Limit payload JSON Express diperbesar ke `10mb` untuk mendukung pengiriman foto nota *base64*.

### 4.1 Daftar Riwayat Stok Masuk
* **Endpoint:** `GET /api/stock/masuk`
* **Query Parameter:** `limit` (opsional, default `20`, maks `200`)
* **Response (`200 OK`):** `{ "data": [ { id, tanggal_pencatatan, supplier_id, nama_supplier, id_produk, nama_produk, jumlah_masuk, satuan, tanggal_kedaluwarsa, stok_sekarang } ] }`

### 4.2 Catat Stok Masuk Manual
* **Endpoint:** `POST /api/stock/masuk`
* **Request Body:**
  ```json
  {
    "tanggal_pencatatan": "2026-12-18",
    "nama_supplier": "PT. Kimia Farma Trading",
    "id_produk": "PRD001",
    "jumlah_masuk": 10,
    "satuan": "Strip",
    "tanggal_kedaluwarsa": "2028-12-31"
  }
  ```
* **Validasi (`400`):** `id_produk`, `nama_supplier`, dan `jumlah_masuk > 0` wajib diisi.

### 4.3 Scan Nota / Faktur (OCR Sharp + Tesseract.js)
* **Endpoint:** `POST /api/stock/scan-nota`
* **Content-Type:** `multipart/form-data` *(menggunakan `uploadNota.any()`, maks **10 MB**; mendukung nama field file fleksibel seperti `invoice_image`, `file`, atau `nota`)*.
* **Pipeline:** Pra-pemrosesan `Sharp` → ekstraksi `Tesseract.js` (`ind+eng`) → *fuzzy match* `string-similarity` ke tabel `products`.

### 4.4 Daftar Riwayat Stok Keluar (Penyesuaian)
* **Endpoint:** `GET /api/stock/keluar`
* **Query Parameter:** `limit` (opsional, default `20`, maks `200`)
* **Response (`200 OK`):** `{ "data": [ { id, tanggal_pencatatan, id_produk, nama_produk, jumlah_keluar, satuan, tanggal_kedaluwarsa, alasan_keluar, keterangan_keluar, stok_sekarang } ] }`

### 4.5 Catat Stok Keluar Otomatis (FEFO)
* **Endpoint:** `POST /api/stock/keluar`
* **Request Body:**
  ```json
  {
    "tanggal_pencatatan": "2026-12-18",
    "id_produk": "PRD001",
    "jumlah_keluar": 3,
    "alasan_keluar": "penjualan",
    "keterangan_keluar": "Transaksi kasir"
  }
  ```
  * Nilai `alasan_keluar`: `penjualan` (dicatat ke `sales` + `sale_items`), atau `kedaluwarsa` / `rusak` / `penyesuaian` (dicatat ke `stock_adjustments`).
  * Mengunci *batch* dengan `FOR UPDATE` terurut `expiry_date ASC` (FEFO) dan memvalidasi stok tersedia.
* **Response (`201 Created`):**
  ```json
  {
    "message": "Stok keluar berhasil dicatat menggunakan metode FEFO.",
    "data": {
      "id_produk": "PRD001",
      "nama_produk": "Amlodipin 5mg",
      "jumlah_keluar": 3,
      "alasan_keluar": "penjualan",
      "keterangan_keluar": "Transaksi kasir",
      "tanggal_pencatatan": "2026-12-18"
    }
  }
  ```
* **Response (`400 Bad Request`):** Input tidak valid, produk tidak ditemukan, atau `jumlah_keluar` melebihi stok tersedia.

---

## 5. Riwayat Mutasi Gabungan & Ekspor CSV (`/api/history`)

### 5.1 Ambil Riwayat Mutasi Stok
* **Endpoint:** `GET /api/history` *(Wajib JWT — `verifyToken`)*
* **Query Parameters:**
  * `jenis`: `semua` | `penjualan` | `stok_masuk` | `stok_keluar`
  * `q`: kata kunci pencarian pada `referensi`, `nama_produk`, atau `keterangan`
  * `page`: default `1`
  * `limit`: default `20`, maks `200`
* **Response (`200 OK`):**
  ```json
  {
    "data": [
      {
        "jenis": "penjualan",
        "tanggal": "2026-12-18",
        "referensi": "TRX-1796536034658",
        "id_produk": "PRD001",
        "nama_produk": "Amlodipin 5mg",
        "perubahan_stok": -3,
        "satuan": "Strip",
        "keterangan": "Penjualan Rp 15000"
      }
    ],
    "meta": { "total": 1, "page": 1, "limit": 20, "total_pages": 1 },
    "rekap": [{ "jenis": "penjualan", "n": 1 }]
  }
  ```

### 5.2 Unduh Riwayat dalam Format CSV
* **Endpoint:** `GET /api/history/export.csv` *(Wajib JWT — `verifyToken`)*
* **Headers Response:**
  * `Content-Type: text/csv; charset=utf-8`
  * `Content-Disposition: attachment; filename="riwayat-stok-afhiat-farma.csv"`
* **Kolom CSV:** `Tanggal,Jenis,Referensi,IDProduk,NamaProduk,PerubahanStok,Satuan,Keterangan`

---

## 6. Saran Order / Procurement & AI Forecasting v2.0.0 (`/api/procurement`)

Backend memanggil layanan **Modal FastAPI v2.0.0** (`https://ziraaaxo--afhiat-farma-forecast-api-fastapi-app.modal.run`) melalui `src/services/aiClient.js` dengan batas *batch* 1000 item/chunk, *cache* in-memory 5 menit (`AI_CACHE_TTL_MS`), tanggal WIB (`Asia/Jakarta`), dan *fallback* lokal otomatis jika service AI tidak tersedia.

### Pemetaan Aturan Keputusan Stok (Modal v2.0.0 → Backend)

| `status_restock` (Modal v2.0.0) | `status_prioritas` (FE) | Aturan |
| :--- | :--- | :--- |
| `Order Now` | `kritis` | `stok_saat_ini <= round(demand_3d_p50)` (untuk SKU aktif dengan `round(buffer_3d_p80) > 0`) |
| `Monitor` | `perlu_pesan` | `round(demand_3d_p50) < stok_saat_ini <= round(buffer_3d_p80)` atau SKU jarang laku (`p80 == 0`) dengan stok `0` |
| `Sufficient` | `aman` | `stok_saat_ini > round(buffer_3d_p80)` |
| `Data Belum Cukup` / `Stok Belum Diketahui` | Fallback lokal | SKU di luar 589 registry (`Unknown_New_SKU`) atau stok null; menggunakan target `min_stock + safety_stock` |

> **Catatan Akurasi Model (`v2.0-custom-split-hybrid`):**
> * **Horizon:** **3 hari (`H+1`, `H+2`, `H+3`)** dengan kuantil **P50 / P80 / P90** (menggantikan referensi lama *Ridge / 9 Hari*).
> * **WAPE `13.33%`** adalah metrik agregat total toko harian (589 SKU, dilatih s.d. `2026-11-27`), **bukan** akurasi per SKU individual.
> * **Segmen 1 (`Fast_Medium`):** Global Direct CatBoost + MultiQuantile (P50, P80, P90).
> * **Segmen 2 (`Intermittent_Lumpy`):** Global Direct CatBoost; kalibrasi Val Set memiliki kecenderungan *overforecast* **~13%** pada test holdout.
> * **Segmen 3 (`Ultra_Sparse`):** Zero point-forecast + *empirical quantile* dari Val Set untuk mencegah *overstock*.

### 6.1 Ambil Rekomendasi Pengadaan Lengkap
* **Endpoint:** `GET /api/procurement` *(Wajib JWT — `verifyToken`)*
* **Query Parameter (Opsional):** `refresh=1` atau `refresh=true` (melewati cache)
* **Contoh Response (`200 OK`):**
  ```json
  {
    "source": "ai_service",
    "active_model": "v2.0-custom-split-hybrid",
    "horizon_days": 3,
    "tanggal_prediksi": "2026-12-18",
    "live_history_sent": true,
    "summary": {
      "total_produk": 659,
      "kritis": 130,
      "perlu_pesan": 136,
      "aman": 393,
      "total_rekomendasi_beli": 1225,
      "rata_rata_lead_time": 2,
      "ai_status_breakdown": {
        "Sufficient": 392,
        "Monitor": 136,
        "Order Now": 61,
        "Data Belum Cukup": 70
      },
      "segment_breakdown": {
        "Unknown_New_SKU": 70,
        "Segmen_1_Fast_Medium": 43,
        "Segmen_2_Intermittent_Lumpy": 345,
        "Segmen_3_Ultra_Sparse": 201
      }
    },
    "generated_at": "2026-12-18T13:55:29",
    "data": [
      {
        "id_produk": "PRD333",
        "nama_produk": "Paramex Tablet",
        "kategori": "Obat Nyeri",
        "satuan": "Strip",
        "stok_saat_ini": 1,
        "stok_minimum": 10,
        "prediksi_kebutuhan": 2.72,
        "safety_stock": 2.45,
        "safety_stock_db": 5,
        "lead_time_hari": 2,
        "rekomendasi_beli": 5,
        "status_prioritas": "kritis",
        "metode_prediksi": "Segmen_1_Fast_Medium",
        "segmen": "Segmen_1_Fast_Medium",
        "status_restock": "Order Now",
        "pred_h1": 0.85,
        "pred_h2": 0.94,
        "pred_h3": 0.93,
        "pred_3d_sum": 2.72,
        "demand_3d_p50": 3.18,
        "buffer_3d_p80": 5.63,
        "demand_3d_p90": 6.93,
        "generated_at": "2026-12-18T13:55:29",
        "nama_supplier": null
      }
    ]
  }
  ```
  *(Jika Modal timeout/error, `source` berubah menjadi `"local_fallback"`, `active_model` menjadi `"MovingAverage_Express"`, `horizon_days` menjadi `9`, dan muncul field `ai_error`.)*

### 6.2 Cek Status Koneksi AI
* **Endpoint:** `GET /api/procurement/status` (Publik)
* **Response (`200 OK` — AI aktif):**
  ```json
  {
    "status": "ok",
    "ai": {
      "status": "ok",
      "service": "modal-forecast-v2",
      "model_version": "v2.0-custom-split-hybrid",
      "trained_until": "2026-11-27",
      "total_registered_skus": 589,
      "notes": {
        "segmen_1": "Global Direct CatBoost (H=1,2,3) + MultiQuantile (P50,P80,P90) dengan kalibrasi Val Set.",
        "segmen_2": "Global Direct CatBoost dipilih atas Hurdle demi kesederhanaan deployment; kalibrasi Val Set memiliki kecenderungan overforecast ~13% pada test holdout.",
        "segmen_3": "Zero point-forecast + empirical quantile dari Val Set untuk mencegah overstock barang ultra-sparse.",
        "evaluation_caveat": "WAPE 13.33% adalah metrik agregat total toko harian (589 SKU), bukan akurasi per SKU individual."
      }
    }
  }
  ```
* **Response (`200 OK` — Fallback):** `{ "status": "ok", "ai": { "status": "fallback", "engine": "express-moving-average", "detail": "..." } }`

### 6.3 Ambil Insights & Evaluasi Model
* **Endpoint:** `GET /api/procurement/insights` (Publik)
* **Response (`200 OK`):** Mengembalikan `{ status: "ok", source, data: { active_model, horizon_days, tanggal_prediksi, live_history_sent, segment_breakdown, ai_status_breakdown, model_evaluation } }` (dengan `model_evaluation.aggregate_daily_wape_pct: 13.33`).

### 6.4 Paksa Pembaruan Prediksi (Bypass Cache)
* **Endpoint:** `POST /api/procurement/refresh` *(Wajib JWT — `verifyToken`)*
* **Response (`200 OK`):** Mengembalikan `{ status: "ok", source, active_model, live_history_sent, summary, generated_at, message }`.

### 6.5 Ringkasan Kontrak Service-to-Service (Express ↔ Modal AI v2.0.0)
* `GET /health` — Cek status server, versi model, dan catatan evaluasi.
* `GET /skus/{id_obat}` — Metadata & segmen satu SKU (`404` jika tidak terdaftar).
* `POST /predict` — Prediksi 1 SKU (`{ id_obat, stok_saat_ini?, tanggal_prediksi, riwayat_penjualan_harian? }`).
* `POST /predict/batch` — Prediksi massal (`{ items: [...] }`), dipanggil oleh `aiClient.js` per chunk maksimal `1000` item.

---

## 7. Chatbot Asisten Operasional Hibrida (`/api/chatbot`)

### 7.1 Kirim Pertanyaan ke Asisten
* **Endpoint:** `POST /api/chatbot` *(Wajib JWT — `verifyToken`)*
* **Model Default:** `gemini-3.5-flash-lite` (via header `x-goog-api-key`, tanpa parameter deprecated `temperature`/`top_p`/`top_k`).
* **Request Body:**
  ```json
  {
    "question": "Berapa stok Paramex Tablet saat ini dan kapan ED terdekatnya?",
    "history": [
      { "role": "user", "content": "Ada berapa produk aktif di apotek?" },
      { "role": "assistant", "content": "Saat ini terdapat 659 produk aktif di sistem inventaris Apotek Afhiat Farma." }
    ]
  }
  ```
  * `question`: wajib, dipotong maks **1000 karakter**.
  * `history`: opsional, maksimal **6 pesan terakhir** yang disanitasi agar selalu diawali `user`, bergantian rapi, dan diakhiri `model` sebelum pertanyaan baru.
* **Response (`200 OK`):**
  ```json
  {
    "status": "ok",
    "reply": "...",
    "source": "gemini_api",
    "model": "gemini-3.5-flash-lite",
    "suggested_questions": [
      "Obat apa saja yang stoknya kritis saat ini?",
      "Bagaimana cara mencatat stok masuk dengan scan nota OCR?",
      "Apa arti status Kritis (P50) dan Perlu Pesan (P80) di Saran Order?"
    ]
  }
  ```
* **Kemungkinan Nilai `source`:**
  * `"gemini_api"` — Dijawab oleh Gemini API dengan konteks *live* dari TiDB Cloud (ringkasan produk, top 10 stok di bawah minimum, nama & lead time supplier tanpa kontak/alamat/NPWP, top 5 batch ED ≤ 90 hari, hasil pencarian produk/PRDxxx, serta snapshot Saran Order AI bila relevan).
  * `"knowledge_base_fallback"` — Dijawab oleh aturan lokal apabila `GEMINI_API_KEY` belum dipasang atau panggilan API gagal/timeout.
  * `"out_of_scope_fallback"` — Ditolak sopan tanpa memanggil Gemini untuk topik luar cakupan (cuaca, politik, olahraga, saham, dll.) maupun diagnosis/resep/dosis medis pribadi.
* **Response (`400 Bad Request`):** `{ "message": "Pertanyaan tidak boleh kosong." }`

---

## 8. Endpoint Inti Standar (`/api/invoices`, `/api/sales`, `/api/inventory`)

### 8.1 Scan & Parsing Gambar Faktur (Preview)
* **Endpoint:** `POST /api/invoices/scan` *(Wajib JWT — `verifyToken`)*
* **Content-Type:** `multipart/form-data`
* **Form Field:** `invoice_image` (`.jpg`, `.jpeg`, `.png`, maks **5 MB**)
* **Catatan:** Belum menyimpan data ke database; mengembalikan `supplier_name`, `invoice_number`, `invoice_date`, `raw_text`, serta array `items` beserta `matched_product`, `match_confidence`, dan `is_new_product`.

### 8.2 Konfirmasi & Simpan Faktur Pembelian
* **Endpoint:** `POST /api/invoices/confirm` *(Wajib JWT — `verifyToken`)*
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
  *(Jika `product_id` bernilai `null`, produk baru otomatis didaftarkan ke master produk sebelum konversi `pack_content` dan penambahan batch.)*
* **Response (`201 Created`):** Mengembalikan `{ status: "success", message, data: { invoice_id, invoice_number, supplier, purchase_date, total_amount, items_processed } }`.

### 8.3 Catat Transaksi Penjualan Kasir (FEFO)
* **Endpoint:** `POST /api/sales` *(Wajib JWT — `verifyToken`)*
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

### 8.4 Riwayat Penjualan Terbaru
* **Endpoint:** `GET /api/sales` *(Wajib JWT — `verifyToken`)*
* **Response (`200 OK`):** Mengembalikan `{ status: "success", total, data }` (tercatat `100` baris terbaru pada pengujian produksi di Vercel; versi dokumentasi awal sebelumnya memuat `50` baris).

### 8.5 Peringatan Stok Menipis & Mendekati Kedaluwarsa
* **Endpoint:** `GET /api/inventory/alerts` *(Wajib JWT — `verifyToken`)*
* **Query Parameter (Opsional):** `days=90` (default `90` hari)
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
  * `alert_level`: `OUT_OF_STOCK` (`0`), `CRITICAL` (`<= safety_stock`), atau `LOW` (`<= min_stock`).
  * `expiry_status`: `EXPIRED`, `CRITICAL_EXPIRY` (`<= 30` hari), atau `NEAR_EXPIRY`.

### 8.6 Catat Penyesuaian Stok Keluar Non-Penjualan
* **Endpoint:** `POST /api/inventory/adjustments` *(Wajib JWT + `ADMIN`)*
* **Request Body:**
  ```json
  {
    "product_id": "PRD001",
    "batch_id": 116,
    "quantity_out": 2,
    "reason": "Kemasan rusak saat penyimpanan",
    "recorded_date": "2026-12-18"
  }
  ```
  *(Jika `batch_id` tidak dikirim, sistem otomatis memilih satu batch dengan stok mencukupi berdasarkan `expiry_date ASC`.)*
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

---

## 9. Pengujian Lokal via `test-dashboard.html`

Untuk pengujian manual cepat di luar cURL/Postman, jalankan server lokal (`npm run dev`), lalu buka file `test-dashboard.html` di root proyek melalui browser untuk menguji endpoint dengan antarmuka web sederhana.