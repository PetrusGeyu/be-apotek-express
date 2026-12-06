# Backend Sistem Manajemen Stok — Apotek Afhiat Farma (`be-apotek-express`)

Backend REST API berbasis **Node.js**, **Express.js**, dan **MariaDB/MySQL** untuk pengelolaan inventaris Apotek Afhiat Farma (Tim **A26-CS205**). Mendukung alokasi stok otomatis berbasis **FEFO (*First-Expired, First-Out*)**, pemindaian faktur pembelian via **OCR Lokal (`Tesseract.js` + `Sharp`)**, serta pemantauan peringatan dini stok menipis dan mendekati kedaluwarsa.

---

## Fitur Utama

* **Manajemen Master Obat & Batch FEFO:** Pelacakan sisa stok per *batch* yang otomatis diurutkan berdasarkan tanggal kedaluwarsa paling dekat (`expiry_date ASC`).
* **Scan Faktur Pembelian Otomatis (OCR):**
  * Pra-pemrosesan gambar otomatis dengan `Sharp` (*grayscale*, *normalize* kontras, *sharpen*, dan *upscaling* resolusi `< 1500px`).
  * Ekstraksi teks faktur secara lokal menggunakan `Tesseract.js` (`ind+eng`) tanpa kuota API eksternal.
  * Pencocokan nama produk otomatis (*fuzzy matching* $\ge 45\%$) menggunakan `string-similarity` terhadap 658+ master produk.
* **Transaksi Kasir FEFO:** Pemotongan stok otomatis dari *batch* dengan tanggal kedaluwarsa paling awal menggunakan transaksi SQL (`BEGIN` / `COMMIT` / `ROLLBACK` + *row-level locking* `FOR UPDATE`).
* **Monitoring Alert & Penyesuaian Stok:** Deteksi dini produk di bawah batas `min_stock` / `safety_stock`, *batch* mendekati kedaluwarsa, serta pencatatan stok rusak, hilang, atau retur.

---

## Struktur Direktori

```text
be-apotek-express/
├── scripts/
│   └── importExcel.js          # Skrip migrasi dataset Excel ke MariaDB
├── src/
│   ├── config/
│   │   └── db.js               # Konfigurasi connection pool MariaDB
│   ├── controllers/
│   │   ├── productController.js
│   │   ├── invoiceController.js
│   │   ├── saleController.js
│   │   └── inventoryController.js
│   ├── routes/
│   │   ├── productRoutes.js
│   │   ├── invoiceRoutes.js
│   │   ├── saleRoutes.js
│   │   └── inventoryRoutes.js
│   ├── services/
│   │   └── invoiceOcrService.js # Pipeline Sharp + Tesseract OCR + Fuzzy Match
│   └── app.js                  # Entry point server Express
├── API_DOCS.md                 # Dokumentasi lengkap kontrak REST API
├── PROJECT_PLAN.md             # Peta jalan & arsitektur pengembangan
├── test-dashboard.html         # Antarmuka web pengujian endpoint API
├── .gitignore
└── .env                        # Konfigurasi environment (tidak di-commit)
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

| Method | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/api/products` | Mengambil seluruh master produk aktif beserta akumulasi stok |
| `GET` | `/api/products/:id/batches` | Mengambil rincian *batch* per produk (diurutkan FEFO) |
| `POST` | `/api/invoices/scan` | Memindai foto faktur pembelian via OCR (mode *preview*) |
| `POST` | `/api/invoices/confirm` | Menyimpan faktur tervalidasi & menambah *batch* stok baru |
| `GET` | `/api/sales` | Mengambil 50 riwayat transaksi penjualan terbaru |
| `POST` | `/api/sales` | Mencatat penjualan kasir & memotong stok otomatis (FEFO) |
| `GET` | `/api/inventory/alerts` | Memantau stok kritis (`min_stock`/`safety_stock`) & *near expiry* |
| `POST` | `/api/inventory/adjustments` | Mencatat stok keluar non-penjualan (rusak/kedaluwarsa/retur) |

---

## Dokumentasi & Pengujian

* **Kontrak API Lengkap:** Baca rincian *request*, parameter, dan struktur *response* JSON pada file **[`API_DOCS.md`](./API_DOCS.md)**.
* **Peta Jalan Proyek:** Lihat pembagian jadwal dan arsitektur pada file **[`PROJECT_PLAN.md`](./PROJECT_PLAN.md)**.
* **Pengujian Visual via Browser:** Buka file **`test-dashboard.html`** menggunakan ekstensi *Live Server* saat server Express berjalan di port `3000` untuk menguji seluruh endpoint secara interaktif.