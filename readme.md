# Backend Sistem Manajemen Stok — Apotek Afhiat Farma (`be-apotek-express`)

Backend REST API berbasis **Node.js**, **Express.js**, dan **TiDB Cloud (MySQL/MariaDB Compatible)** untuk pengelolaan inventaris Apotek Afhiat Farma (Tim **A26-CS205**). Mendukung alokasi stok otomatis berbasis **FEFO (*First-Expired, First-Out*)**, pemindaian faktur/nota pembelian via **OCR lokal (`Sharp` + `Tesseract.js`)**, integrasi **AI Demand Forecasting v2.0.0 (Modal FastAPI)**, serta **Chatbot Asisten Operasional hibrida (Gemini API)**.

* **URL Produksi (Vercel):** `https://be-apotek-express.vercel.app`
* **URL Lokal:** `http://localhost:3000`
* **Dokumentasi Kontrak API:** Lihat [`API_DOCS.md`](./API_DOCS.md)

---

## Fitur Utama

* **Autentikasi & Hak Akses (JWT):** Login berbasis token JWT (berlaku 24 jam) dengan middleware `verifyToken` dan `requireAdmin`, serta kompatibilitas profil user untuk Frontend React (`GET /api/auth/me`).
* **Manajemen Master Obat, Supplier & Batch FEFO:** CRUD produk (soft delete `is_active = FALSE`), CRUD supplier/PBF beserta `lead_time_days`, dan pelacakan sisa stok per *batch* diurutkan berdasarkan `expiry_date ASC`.
* **Transaksi Penjualan & Stok Keluar FEFO:** Pemotongan stok otomatis dari *batch* dengan tanggal kedaluwarsa terdekat menggunakan transaksi SQL atomik (`BEGIN` / `COMMIT` / `ROLLBACK` + `SELECT ... FOR UPDATE`).
* **Scan Nota / Faktur Otomatis (OCR):** Pra-pemrosesan gambar dengan `Sharp` (*grayscale*, *normalize*, *sharpen*), ekstraksi teks dengan `Tesseract.js` (`ind+eng`), dan pencocokan nama obat menggunakan *fuzzy matching* (`string-similarity`).
* **Riwayat Mutasi & Ekspor CSV:** Gabungan log `stok_masuk`, `penjualan`, dan `stok_keluar` (penyesuaian) lengkap dengan filter, paginasi, dan unduhan CSV (`GET /api/history/export.csv`).
* **Rekomendasi Pengadaan / Saran Order (Modal AI Forecast v2.0.0):**
  * Terhubung ke service FastAPI di Modal (`v2.0-custom-split-hybrid`) untuk horizon prediksi **3 hari (`H+1`, `H+2`, `H+3`)** dengan kuantil **P50 / P80 / P90** bagi **589 SKU terdaftar** (dilatih s.d. `2026-11-27`).
  * Dilengkapi *in-memory cache* 5 menit (`AI_CACHE_TTL_MS`), dukungan pengiriman riwayat penjualan 28 hari terakhir secara *live*, serta *fallback* otomatis ke perhitungan lokal (`MovingAverage_Express` / `Fallback_Local (SKU Baru)`).
* **Chatbot Asisten Operasional Hibrida (`POST /api/chatbot`):**
  * Menggunakan **Gemini API** (`gemini-3.5-flash-lite` via `fetch` bawaan Node.js 18+ dengan header `x-goog-api-key`) yang membaca konteks *live* dari TiDB Cloud tanpa mengirim data sensitif (nomor HP/NPWP/alamat supplier, password, atau token).
  * Dilengkapi filter topik luar cakupan & guardrail medis (`out_of_scope_fallback`) serta *fallback* berbasis aturan lokal (`knowledge_base_fallback`).

---

## Arsitektur & Teknologi

| Lapisan | Teknologi |
| :--- | :--- |
| Runtime & Web Framework | Node.js 18+ (`fetch` bawaan), Express.js |
| Database Produksi / Lokal | TiDB Cloud Starter (`ap-southeast-1`, port `4000`, TLSv1.2+) / MariaDB-MySQL lokal (port `3306`) |
| Driver & Query | `mysql2/promise` (patuh `ONLY_FULL_GROUP_BY`) |
| Autentikasi & Middleware | JWT (`verifyToken`, `requireAdmin`), `cors`, `dotenv`, `multer` |
| OCR Lokal | `sharp`, `tesseract.js` (`ind+eng`), `string-similarity` |
| Migrasi Dataset | `xlsx` (`scripts/importExcel.js`) |
| AI Forecasting Eksternal | FastAPI di Modal (`https://ziraaaxo--afhiat-farma-forecast-api-fastapi-app.modal.run`) |
| AI Chatbot | Google Gemini API (`gemini-3.5-flash-lite`, opsional `gemini-4-hydrogen`) |
| Deployment | Vercel Serverless Functions (direkomendasikan region `sin1` / Singapore) |

### Tabel Database Utama (`apotek_afhiat_farma`)

Skema di TiDB Cloud mencakup 9 tabel relasional terverifikasi: `categories`, `products`, `suppliers`, `users`, `purchase_invoices`, `stock_batches`, `sales`, `sale_items`, dan `stock_adjustments`.

---

## Struktur Direktori

```text
be-apotek-express/
├── scripts/
│   └── importExcel.js              # Skrip migrasi dataset Excel ke database
├── src/
│   ├── config/
│   │   └── db.js                   # Connection pool mysql2 (support SSL TiDB Cloud)
│   ├── controllers/
│   │   ├── feAdapterController.js  # Adapter endpoint FE React & integrasi Procurement Modal v2.0.0
│   │   ├── productController.js    # Query batch produk FEFO
│   │   ├── invoiceController.js    # Scan & konfirmasi faktur pembelian
│   │   ├── saleController.js       # Transaksi penjualan kasir FEFO
│   │   └── inventoryController.js  # Alert stok menipis/kedaluwarsa & adjustment
│   ├── middlewares/
│   │   └── authMiddleware.js       # Verifikasi JWT (verifyToken) & role (requireAdmin)
│   ├── routes/
│   │   ├── authRoutes.js           # POST /api/auth/register
│   │   ├── productRoutes.js        # GET /api/products/:id/batches
│   │   ├── invoiceRoutes.js        # /api/invoices/scan, /api/invoices/confirm
│   │   ├── saleRoutes.js           # /api/sales
│   │   └── inventoryRoutes.js      # /api/inventory/alerts, /api/inventory/adjustments
│   ├── services/
│   │   ├── invoiceOcrService.js    # Pipeline Sharp + Tesseract.js + string-similarity
│   │   ├── aiClient.js             # HTTP client ke Modal Forecast API v2.0.0
│   │   └── chatbotService.js       # Chatbot hibrida Gemini API + Live DB + Guardrail
│   └── app.js                      # Entry point Express
├── API_DOCS.md                     # Dokumentasi lengkap kontrak REST API
├── PROJECT_PLAN.md                 # Peta jalan & arsitektur pengembangan
├── README.md                       # Halaman utama repositori
├── schema.sql                      # Skema SQL database
├── test-dashboard.html             # Halaman HTML pengujian endpoint (lokal)
├── .gitignore
├── .env                            # Tidak di-commit ke Git
└── package.json
```

---

## Konfigurasi Environment Variables

Buat file `.env` di root proyek (jangan pernah di-commit ke repositori) untuk lokal, dan daftarkan seluruh variabel berikut pada **Vercel → Settings → Environment Variables** untuk produksi:

```env
# Server (jangan diset manual pada PaaS yang menginjeksi PORT otomatis)
PORT=3000

# Database — Lokal (MariaDB/MySQL)
DB_HOST=localhost
DB_PORT=3306
DB_USER=your_local_db_user
DB_PASSWORD=your_local_db_password
DB_NAME=apotek_afhiat_farma
DB_SSL=false

# Database — Produksi (TiDB Cloud Starter, wajib TLS/SSL)
# DB_HOST=gateway01.ap-southeast-1.prod.aws.tidbcloud.com
# DB_PORT=4000
# DB_USER=<PREFIX>.root
# DB_PASSWORD=<TIDB_PASSWORD>
# DB_NAME=apotek_afhiat_farma
# DB_SSL=true

# Autentikasi JWT (generate string acak 64 karakter hex untuk produksi)
JWT_SECRET=your_random_64_char_hex_secret

# AI Demand Forecasting (Modal FastAPI v2.0.0)
AI_API_URL=[https://ziraaaxo--afhiat-farma-forecast-api-fastapi-app.modal.run](https://ziraaaxo--afhiat-farma-forecast-api-fastapi-app.modal.run)
AI_TIMEOUT_MS=25000
AI_CACHE_TTL_MS=300000

# AI Chatbot (Google AI Studio — gunakan x-goog-api-key)
# Catatan: model gemini-2.5-flash deprecated sejak 1 Des 2026; gunakan gemini-3.5-flash-lite
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_TIMEOUT_MS=15000
```

Cara membuat `JWT_SECRET` acak via terminal:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## Cara Menjalankan di Lokal

1. **Instal dependensi:**
   ```bash
   npm install
   ```
2. **Siapkan database & impor data awal (opsional bila belum memakai TiDB Cloud):**
   * Pastikan database `apotek_afhiat_farma` sudah dibuat dari `schema.sql`.
   * Pastikan kolom tambahan tabel `suppliers` tersedia:
     ```sql
     ALTER TABLE suppliers
       ADD COLUMN IF NOT EXISTS contact VARCHAR(100) DEFAULT '',
       ADD COLUMN IF NOT EXISTS address TEXT,
       ADD COLUMN IF NOT EXISTS lead_time_days INT DEFAULT 2;
     ```
   * Bila mengimpor dari Excel, jalankan skrip migrasi `scripts/importExcel.js` (pastikan file Excel tidak ikut di-commit).
3. **Jalankan server development:**
   ```bash
   npm run dev
   ```
   atau mode standar:
   ```bash
   npm start
   ```
4. **Integrasi dengan Frontend React (Vite):**
   * Atur `VITE_API_URL` ke `https://be-apotek-express.vercel.app` (produksi, tanpa `/` di akhir) atau arahkan `server.proxy['/api'].target` di `frontend/vite.config.mjs` ke `http://127.0.0.1:3000` (lokal).
   * Pastikan `VITE_STATIC_DEMO=true` tidak aktif agar Frontend menembak backend nyata.

---

## Ringkasan Endpoint Utama

| Grup | Endpoint | Autentikasi |
| :--- | :--- | :--- |
| Health Check | `GET /` | Publik |
| Auth & Sesi | `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/me`, `POST /api/auth/logout` | `/me` wajib JWT |
| Dashboard | `GET /api/dashboard?days=7\|30` | JWT |
| Master Produk & Batch | `GET /api/products`, `GET /api/products/:id/batches`, `POST/PUT/DELETE /api/products` | `POST/PUT/DELETE` JWT + ADMIN |
| Master Supplier | `GET /api/suppliers`, `POST/PUT/DELETE /api/suppliers` | `GET` JWT; `POST/PUT/DELETE` JWT + ADMIN |
| Stok Adapter FE | `GET/POST /api/stock/masuk`, `POST /api/stock/scan-nota`, `GET/POST /api/stock/keluar` | JWT |
| Riwayat & CSV | `GET /api/history`, `GET /api/history/export.csv` | JWT |
| Procurement & AI | `GET /api/procurement`, `GET /api/procurement/status`, `GET /api/procurement/insights`, `POST /api/procurement/refresh` | `/procurement` & `/refresh` JWT |
| Chatbot Gemini | `POST /api/chatbot` | JWT |
| Route Inti Standar | `POST /api/invoices/scan`, `POST /api/invoices/confirm`, `GET/POST /api/sales`, `GET /api/inventory/alerts`, `POST /api/inventory/adjustments` | JWT (`adjustments` ADMIN) |

---

## Catatan Deployment, Operasional & Keamanan

* **Region Vercel:** Atur *Function Region* Vercel ke **`sin1` (Singapore)** agar latensi ke cluster TiDB Cloud (`ap-southeast-1`) minimal, lalu lakukan **Redeploy**.
* **Uji Coba di Produksi (Status):** Endpoint `POST /api/auth/login`, `GET /api/suppliers`, `GET /api/sales`, `GET /api/dashboard`, `GET /api/inventory/alerts`, `GET /api/procurement`, `GET /api/procurement/status`, `GET /api/procurement/insights`, dan `POST /api/chatbot` (mengembalikan `"source": "gemini_api"`, model `"gemini-3.5-flash-lite"`) telah teruji berjalan di Vercel.
* **Hal yang Perlu Diverifikasi / Diperkeras:**
  * Operasi tulis (`POST`/`PUT`/`DELETE`) dan OCR `POST /api/stock/scan-nota` (`sharp` + `tesseract.js`) di lingkungan *serverless* Vercel perlu diuji langsung untuk memastikan tidak terbentur batas memori, timeout, atau path file `.traineddata`.
  * Periksa `live_history_sent` pada `/api/procurement`: apabila transaksi 28 hari terakhir di DB baru berisi sedikit data *dummy* uji coba, pengiriman `riwayat_penjualan_harian` yang hampir seluruhnya nol dapat menekan prediksi model.
  * Disarankan menambahkan hardening produksi (`helmet`, `express-rate-limit`), membatasi `POST /api/auth/register`, mengganti password akun uji default, serta memastikan `.env` tidak pernah masuk riwayat Git (`git log --oneline -- .env`).
  * Respons `POST /api/chatbot` dari Gemini dapat mengandung format Markdown (`**`, `*`); pastikan UI Frontend merender Markdown atau tambahkan instruksi teks polos di `SYSTEM_PROMPT` (`src/services/chatbotService.js`).

---

## Verifikasi Cepat (cURL)

```bash
BASE="[https://be-apotek-express.vercel.app](https://be-apotek-express.vercel.app)"

# 1. Status layanan AI Forecast Modal v2.0.0
curl "$BASE/api/procurement/status"

# 2. Insights & metrik evaluasi model AI
curl "$BASE/api/procurement/insights"

# 3. Login untuk mengambil token JWT
curl -X POST "$BASE/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"<USERNAME>","password":"<PASSWORD>"}'

# 4. Uji Chatbot hibrida Gemini API + data live TiDB Cloud
curl -X POST "$BASE/api/chatbot" \
  -H "Authorization: Bearer <TOKEN_JWT>" \
  -H "Content-Type: application/json" \
  -d '{"question":"Berapa stok Paramex Tablet saat ini dan kapan ED terdekatnya?"}'
```

*(Pastikan file `.gitignore` mencakup `node_modules/`, `.env`, `*.traineddata`, file dataset Excel, dan file gambar uji lokal sebelum melakukan `git push`.)*