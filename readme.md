# Backend Sistem Manajemen Stok — Apotek Afhiat Farma (`be-apotek-express`)

Backend REST API berbasis **Node.js**, **Express.js**, dan **MariaDB/MySQL** untuk pengelolaan inventaris Apotek Afhiat Farma (Tim **A26-CS205**). Mendukung autentikasi berbasis **JWT & Role**, manajemen master obat & supplier, alokasi stok otomatis berbasis **FEFO (*First-Expired, First-Out*)**, pemindaian faktur/nota pembelian via **OCR Lokal (`Tesseract.js` + `Sharp`)**, serta kompatibilitas penuh dengan antarmuka **Frontend React**.

---

## Fitur Utama

* **Autentikasi & Otorisasi (JWT + Role):**
  * Registrasi akun dan login (`POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`) dengan enkripsi `bcryptjs`.
  * Pembagian hak akses antara **Pemilik / Admin (`ADMIN`)** dan **Pengelola / Kasir (`KASIR`)** melalui *middleware* `verifyToken` dan `requireAdmin`.
* **CRUD Master Obat & Supplier:**
  * Pengelolaan lengkap katalog 658+ SKU produk (`GET`, `POST`, `PUT`, `DELETE /api/products`) beserta *soft-delete* (`is_active = FALSE`) agar riwayat transaksi tetap terjaga.
  * Pengelolaan data mitra PBF/Supplier (`GET`, `POST`, `PUT`, `DELETE /api/suppliers`) beserta pencatatan *lead time* pengiriman.
* **Manajemen Batch & Transaksi FEFO (*First-Expired, First-Out*):**
  * Pelacakan sisa stok per *batch* yang otomatis diurutkan berdasarkan tanggal kedaluwarsa terdekat (`expiry_date ASC`).
  * Pemotongan stok otomatis pada transaksi penjualan maupun stok keluar non-penjualan (`POST /api/sales` & `POST /api/stock/keluar`) menggunakan transaksi SQL (`BEGIN` / `COMMIT` / `ROLLBACK` + *row-level locking* `FOR UPDATE`).
* **Scan Faktur / Nota Pembelian Otomatis (OCR):**
  * Pra-pemrosesan gambar dengan `Sharp` (*grayscale*, *normalize* kontras, *sharpen*, dan *upscaling* resolusi `< 1500px`).
  * Ekstraksi teks faktur secara lokal menggunakan `Tesseract.js` (`ind+eng`) tanpa kuota API eksternal.
  * Pencocokan nama produk otomatis (*fuzzy matching* $\ge 45\%$) menggunakan `string-similarity`.
* **Dasbor Agregasi, Riwayat Mutasi & Ekspor CSV:**
  * Ringkasan KPI, tren penjualan harian (7/30 hari), distribusi kategori, peringatan stok kritis/menipis (`GET /api/dashboard` & `GET /api/inventory/alerts`), rekomendasi pengadaan (`GET /api/procurement`), serta log mutasi gabungan yang dapat diunduh ke format CSV (`GET /api/history/export.csv`).

---

## Struktur Direktori

```text
be-apotek-express/
├── scripts/
│   └── importExcel.js              # Skrip migrasi dataset Excel ke MariaDB
├── src/
│   ├── config/
│   │   └── db.js                   # Konfigurasi connection pool MariaDB
│   ├── controllers/
│   │   ├── authController.js       # Registrasi & login JWT
│   │   ├── productController.js    # CRUD master produk & batch FEFO
│   │   ├── invoiceController.js    # Scan OCR & konfirmasi faktur
│   │   ├── saleController.js       # Transaksi penjualan kasir FEFO
│   │   ├── inventoryController.js  # Monitoring alert & penyesuaian stok
│   │   └── feAdapterController.js  # Adapter endpoint terintegrasi Frontend React
│   ├── middlewares/
│   │   └── authMiddleware.js       # Verifikasi Bearer Token & validasi role ADMIN
│   ├── routes/
│   │   ├── authRoutes.js
│   │   ├── productRoutes.js
│   │   ├── invoiceRoutes.js
│   │   ├── saleRoutes.js
│   │   └── inventoryRoutes.js
│   ├── services/
│   │   └── invoiceOcrService.js    # Pipeline Sharp + Tesseract OCR + Fuzzy Match
│   └── app.js                      # Entry point server Express
├── API_DOCS.md                     # Dokumentasi lengkap kontrak REST API
├── PROJECT_PLAN.md                 # Peta jalan & arsitektur pengembangan
├── test-dashboard.html             # Antarmuka web pengujian endpoint API
├── .gitignore
└── .env                            # Konfigurasi environment (tidak di-commit)
```

---

## Cara Menjalankan di Lokal

### 1. Clone & Instal Dependensi
```bash
git clone <URL-REPO-GITHUB-KAMU>
cd be-apotek-express
npm install
```

### 2. Konfigurasi Environment (`.env`)
Buat file `.env` di folder utama dan sesuaikan dengan kredensial MariaDB lokal:
```env
PORT=3000
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=password_kamu
DB_NAME=apotek_afhiat_farma
JWT_SECRET=rahasia_apotek_afhiat_farma_2026
```

### 3. Migrasi Data Awal (Opsional jika database belum terisi)
Letakkan file `Dataset Apotek Afhiat Farma.xlsx` di folder utama proyek, lalu jalankan:
```bash
node scripts/importExcel.js
```

### 4. Jalankan Server
```bash
npm run dev   # mode development (nodemon)
# atau
npm start     # mode produksi
```

---

## Daftar Endpoint Utama

### Autentikasi
| Method | Endpoint | Akses | Deskripsi |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Publik | Mendaftarkan akun pengguna baru (`ADMIN` / `KASIR`) |
| `POST` | `/api/auth/login` | Publik | Autentikasi & mendapatkan token JWT |
| `GET` | `/api/auth/me` | Token | Mengambil profil pengguna dari sesi aktif |

### Master Produk & Supplier
| Method | Endpoint | Akses | Deskripsi |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/products` | Publik | Mengambil daftar produk aktif (mendukung pencarian & paginasi) |
| `GET` | `/api/products/:id/batches` | Publik | Mengambil rincian *batch* stok produk (diurutkan FEFO) |
| `POST` | `/api/products` | Admin | Menambahkan produk obat baru secara manual |
| `PUT` | `/api/products/:id` | Admin | Memperbarui data master obat (harga, satuan, batas stok) |
| `DELETE` | `/api/products/:id` | Admin | Menonaktifkan produk (*soft-delete*) |
| `GET` | `/api/suppliers` | Token | Mengambil daftar supplier beserta statistik pengiriman |
| `POST` / `PUT` / `DELETE` | `/api/suppliers` | Admin | Menambah, mengubah, atau menghapus data supplier |

### Transaksi Stok, OCR & Analitik
| Method | Endpoint | Akses | Deskripsi |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/invoices/scan` & `/api/stock/scan-nota` | Token | Memindai foto faktur/nota via OCR (`Sharp` + `Tesseract.js`) |
| `POST` | `/api/invoices/confirm` & `/api/stock/masuk` | Token | Menyimpan stok masuk ke *batch* baru |
| `POST` | `/api/sales` & `/api/stock/keluar` | Token | Mencatat penjualan/stok keluar & memotong stok otomatis (FEFO) |
| `GET` | `/api/dashboard` | Token | Mengambil ringkasan KPI, grafik tren penjualan, & stok kritis |
| `GET` | `/api/inventory/alerts` | Token | Memantau produk di bawah batas minimum & mendekati kedaluwarsa |
| `GET` | `/api/history` & `/api/history/export.csv` | Token | Riwayat mutasi stok gabungan & unduh laporan CSV |
| `GET` | `/api/procurement` | Token | Rekomendasi pengadaan obat (*saran order*) |

---

## Dokumentasi & Pengujian

* **Kontrak API Lengkap:** Baca rincian *request*, parameter, dan struktur *response* JSON pada file [**`API_DOCS.md`**](./API_DOCS.md).
* **Peta Jalan Proyek:** Lihat pembagian jadwal dan arsitektur pada file [**`PROJECT_PLAN.md`**](./PROJECT_PLAN.md).
* **Integrasi Frontend React:** Jalankan aplikasi Frontend di port `5173` dengan konfigurasi *proxy* `/api` mengarah ke `http://127.0.0.1:3000`.