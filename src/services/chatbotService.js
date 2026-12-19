const db = require('../config/db');

const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
const GEMINI_TIMEOUT_MS = Math.max(3000, Number(process.env.GEMINI_TIMEOUT_MS) || 15000);
const MAX_QUESTION_LENGTH = 1000;

const DEFAULT_SUGGESTIONS = [
  'Obat apa saja yang stoknya kritis saat ini?',
  'Bagaimana cara mencatat stok masuk dengan scan nota OCR?',
  'Apa arti status Kritis (P50) dan Perlu Pesan (P80) di Saran Order?',
];

const OUT_OF_SCOPE_PATTERNS = [
  /\b(cuaca|prakiraan|presiden|pemilu|politik|partai|saham|crypto|bitcoin|bola|sepak ?bola|skor|liga|film|drakor|gosip|resep masakan)\b/i,
  /\b(resep dokter|diagnosis|diagnosa|dosis untuk saya|minum obat apa|sakit saya|keluhan saya|penyakit saya|pengobatan pribadi)\b/i,
];

const PROCUREMENT_INTENT_PATTERN =
  /\b(saran order|pengadaan|restock|reorder|order now|monitor|sufficient|prediksi|forecast|p50|p80|p90|wape|segmen|catboost|buffer|kritis|perlu pesan|saran beli|safety stock|lead time)\b/i;

const STOPWORDS = new Set([
  'yang', 'dan', 'atau', 'apa', 'ada', 'berapa', 'stok', 'obat', 'produk', 'barang',
  'bagaimana', 'gimana', 'cara', 'ini', 'itu', 'untuk', 'dari', 'dengan', 'bisa',
  'saya', 'aku', 'tolong', 'cek', 'lihat', 'liat', 'tampilkan', 'daftar', 'saat',
  'hari', 'menu', 'saran', 'order', 'rekomendasi', 'beli', 'pesan', 'kritis',
  'menipis', 'habis', 'aman', 'status', 'jual', 'harga', 'masuk', 'keluar',
  'supplier', 'pbf', 'faktur', 'nota', 'scan', 'ocr', 'rusak', 'kedaluwarsa',
  'kadaluarsa', 'expired', 'exp', 'riwayat', 'csv', 'dasbor', 'dashboard',
  'panduan', 'apotek', 'afhiat', 'farma', 'dong', 'nya', 'kah', 'mohon', 'mau',
  'ingin', 'tahu', 'info', 'detail', 'semua', 'paling', 'segera', 'saja', 'aja',
  'dalam', 'pada', 'bawah', 'atas', 'lebih', 'kurang', 'jadi', 'kalau', 'jika',
  'sudah', 'belum', 'perlu', 'harus', 'buat', 'bikin', 'catat', 'mencatat',
  'hitung', 'rumus', 'arti', 'maksud', 'jelaskan', 'tentang', 'apakah', 'mana',
  'siapa', 'kapan', 'kenapa', 'mengapa', 'masih', 'hanya', 'cuma', 'sekarang',
  'terdekat', 'terlama', 'terbaru', 'sedang', 'hampir', 'akan', 'boleh', 'mohon',
  'unit', 'strip', 'botol', 'box', 'pcs', 'tab', 'tablet', 'kapsul', 'tube',
]);

const SYSTEM_PROMPT = `Anda adalah Asisten Operasional Sistem Inventaris Apotek Afhiat Farma.
Jawablah selalu dalam Bahasa Indonesia yang ringkas, ramah, jelas, dan langsung pada inti.

Panduan Sistem Aplikasi Web Apotek Afhiat Farma:
1. Dasbor Utama: Ringkasan KPI (total produk, kategori, supplier, stok menipis), tren penjualan 7/30 hari, distribusi kategori, top produk, dan peringatan stok menipis (garis merah = kritis, amber = menipis).
2. Data Produk: Katalog produk aktif (format kode PRDxxx), pencarian, filter kategori, dan pengelolaan batas stok minimum, safety stock, serta lead time (admin/pemilik).
3. Stok Masuk: Input manual (pilih produk, supplier, jumlah > 0, tanggal kedaluwarsa) atau Scan Nota OCR (Sharp + Tesseract.js) untuk membaca foto faktur pembelian otomatis lalu ditinjau sebelum disimpan.
4. Stok Keluar: Mendukung alasan penjualan, kedaluwarsa, rusak, atau penyesuaian. Sistem memotong stok otomatis per batch memakai metode FEFO (First-Expired, First-Out), yakni batch dengan tanggal kedaluwarsa terdekat keluar terlebih dahulu.
5. Riwayat Stok & Penjualan: Log gabungan stok masuk, penjualan, dan stok keluar penyesuaian, lengkap dengan tombol unduh CSV.
6. Saran Order (AI Forecasting v2.0.0):
   - Model aktif: v2.0-custom-split-hybrid di Modal (horizon prediksi 3 hari: H+1, H+2, H+3, bukan 9 hari).
   - Segmentasi 589 SKU terdaftar (dilatih s.d. 27 Nov 2026): Segmen 1 (Fast/Medium) & Segmen 2 (Intermittent/Lumpy) memakai Global Direct CatBoost + MultiQuantile (P50, P80, P90); Segmen 3 (Ultra-Sparse) memakai Zero point-forecast + empirical quantile. SKU di luar 589 registry memakai fallback lokal berbasis min_stock & safety_stock.
   - Aturan status: Kritis ("Order Now") jika stok <= round(demand_3d_p50) dengan rekomendasi beli ceil(buffer_3d_p80 - stok); Perlu Pesan ("Monitor") jika round(demand_3d_p50) < stok <= round(buffer_3d_p80) atau SKU jarang laku (p80 == 0) dengan stok 0; Aman ("Sufficient") jika stok > round(buffer_3d_p80) dengan rekomendasi beli 0.
   - Catatan akurasi penting: WAPE 13,33% adalah metrik agregat total toko harian (589 SKU), bukan akurasi per SKU individual; Segmen 2 cenderung overforecast sekitar ~13%.
7. Data Supplier: Kelola daftar PBF/distributor resmi dan estimasi lead time pengiriman (hari).
8. Panduan: Ringkasan alur pemakaian aplikasi.

Aturan Ketat:
- Gunakan HANYA data dari blok "DATA LIVE DATABASE" di prompt user untuk angka stok, harga, kedaluwarsa, supplier, dan saran order. Jangan mengarang angka atau stok produk yang tidak tercantum.
- Jika produk yang ditanyakan tidak muncul di data live, katakan belum ditemukan di cuplikan data dan arahkan pengguna mengecek menu Data Produk.
- Jika ditanya di luar operasional sistem inventaris Apotek Afhiat Farma (politik, cuaca, olahraga, hiburan, saham), tolak dengan sopan.
- JANGAN memberikan diagnosis penyakit, resep dokter, atau rekomendasi dosis obat personal. Arahkan pengguna berkonsultasi dengan dokter atau apoteker berlisensi.`;

function formatRupiah(value) {
  return `Rp ${Math.round(Number(value) || 0).toLocaleString('id-ID')}`;
}

function isOutOfScope(question) {
  return OUT_OF_SCOPE_PATTERNS.some((re) => re.test(question));
}

function extractSearchTerms(question) {
  const tokens = String(question || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  const unique = [];
  for (const tok of tokens) {
    const isSku = /^prd\d+$/i.test(tok);
    const isWord = tok.length >= 3 && /[a-z]/.test(tok) && !STOPWORDS.has(tok);
    if ((isSku || isWord) && !unique.includes(tok)) {
      unique.push(tok);
    }
    if (unique.length >= 4) break;
  }
  return unique;
}

function pickSuggestedQuestions(question) {
  const q = String(question || '').toLowerCase();
  if (q.includes('stok masuk') || q.includes('ocr') || q.includes('nota')) {
    return [
      'Bagaimana cara mencatat stok keluar dengan metode FEFO?',
      'Supplier apa saja yang terdaftar beserta lead time-nya?',
      'Obat apa saja yang stoknya kritis saat ini?',
    ];
  }
  if (q.includes('stok keluar') || q.includes('fefo') || q.includes('rusak') || q.includes('kedaluwarsa')) {
    return [
      'Batch obat mana yang paling dekat tanggal kedaluwarsanya?',
      'Bagaimana cara ekspor riwayat mutasi stok ke CSV?',
      'Obat apa saja yang stoknya kritis saat ini?',
    ];
  }
  if (PROCUREMENT_INTENT_PATTERN.test(q)) {
    return [
      'Kenapa WAPE 13,33% bukan akurasi per SKU?',
      'Bagaimana cara membaca status SKU Baru (Fallback Lokal)?',
      'Obat apa saja yang stoknya kritis saat ini?',
    ];
  }
  return DEFAULT_SUGGESTIONS;
}

async function fetchLiveContext(question, getProcurementSnapshot) {
  const terms = extractSearchTerms(question);
  const needProcurement = PROCUREMENT_INTENT_PATTERN.test(question);

  const summaryPromise = db.query(`
    SELECT
      COUNT(*) AS total_produk,
      COUNT(DISTINCT t.category_id) AS total_kategori,
      SUM(CASE WHEN t.stok_saat_ini < t.min_stock THEN 1 ELSE 0 END) AS stok_menipis,
      SUM(CASE WHEN t.stok_saat_ini = 0 THEN 1 ELSE 0 END) AS stok_habis
    FROM (
      SELECT p.id, p.category_id, p.min_stock, COALESCE(SUM(sb.current_qty), 0) AS stok_saat_ini
      FROM products p
      LEFT JOIN stock_batches sb ON p.id = sb.product_id AND sb.current_qty > 0
      WHERE p.is_active = TRUE
      GROUP BY p.id, p.category_id, p.min_stock
    ) t
  `);

  const lowStockPromise = db.query(`
    SELECT
      p.id, p.name, p.sell_unit, p.min_stock, p.safety_stock,
      COALESCE(SUM(sb.current_qty), 0) AS stok_saat_ini
    FROM products p
    LEFT JOIN stock_batches sb ON p.id = sb.product_id AND sb.current_qty > 0
    WHERE p.is_active = TRUE
    GROUP BY p.id, p.name, p.sell_unit, p.min_stock, p.safety_stock
    HAVING COALESCE(SUM(sb.current_qty), 0) < p.min_stock
    ORDER BY (p.min_stock - COALESCE(SUM(sb.current_qty), 0)) DESC, p.name ASC
    LIMIT 10
  `);

  // Hanya ambil nama & lead time (tanpa nomor HP/NPWP/alamat)
  const supplierPromise = db.query(
    'SELECT name, lead_time_days FROM suppliers ORDER BY name ASC LIMIT 20'
  );

  const expiringPromise = db.query(`
    SELECT
      sb.product_id, p.name, sb.current_qty, sb.unit,
      DATE_FORMAT(sb.expiry_date, '%Y-%m-%d') AS expiry_date
    FROM stock_batches sb
    JOIN products p ON sb.product_id = p.id
    WHERE p.is_active = TRUE
      AND sb.current_qty > 0
      AND sb.expiry_date IS NOT NULL
      AND sb.expiry_date <= DATE_ADD(CURDATE(), INTERVAL 90 DAY)
    ORDER BY sb.expiry_date ASC
    LIMIT 5
  `);

  const productLookupPromise =
    terms.length > 0
      ? (() => {
          const whereParts = [];
          const params = [];
          for (const t of terms) {
            if (/^prd\d+$/i.test(t)) {
              whereParts.push('UPPER(p.id) = ?');
              params.push(t.toUpperCase());
            } else {
              whereParts.push('LOWER(p.name) LIKE ?');
              params.push(`%${t}%`);
            }
          }
          return db.query(
            `SELECT
               p.id, p.name, COALESCE(c.name, 'Lainnya') AS kategori,
               p.sell_unit, p.sell_price, p.min_stock, p.safety_stock,
               COALESCE(SUM(sb.current_qty), 0) AS stok_saat_ini,
               DATE_FORMAT(MIN(sb.expiry_date), '%Y-%m-%d') AS ed_terdekat
             FROM products p
             LEFT JOIN categories c ON p.category_id = c.id
             LEFT JOIN stock_batches sb ON p.id = sb.product_id AND sb.current_qty > 0
             WHERE p.is_active = TRUE AND (${whereParts.join(' OR ')})
             GROUP BY p.id, p.name, c.name, p.sell_unit, p.sell_price, p.min_stock, p.safety_stock
             ORDER BY p.name ASC
             LIMIT 8`,
            params
          );
        })()
      : Promise.resolve([[]]);

  const procurementPromise =
    typeof getProcurementSnapshot === 'function'
      ? getProcurementSnapshot({ allowLiveFetch: needProcurement })
      : Promise.resolve(null);

  const [
    summaryRes,
    lowStockRes,
    supplierRes,
    expiringRes,
    lookupRes,
    procurementRes,
  ] = await Promise.allSettled([
    summaryPromise,
    lowStockPromise,
    supplierPromise,
    expiringPromise,
    productLookupPromise,
    procurementPromise,
  ]);

  const summary =
    summaryRes.status === 'fulfilled' ? summaryRes.value[0]?.[0] || null : null;
  const lowStock =
    lowStockRes.status === 'fulfilled' ? lowStockRes.value[0] || [] : [];
  const suppliers =
    supplierRes.status === 'fulfilled' ? supplierRes.value[0] || [] : [];
  const expiring =
    expiringRes.status === 'fulfilled' ? expiringRes.value[0] || [] : [];
  const matchedProducts =
    lookupRes.status === 'fulfilled' ? lookupRes.value[0] || [] : [];
  const procurement =
    procurementRes.status === 'fulfilled' ? procurementRes.value : null;

  return { summary, lowStock, suppliers, expiring, matchedProducts, procurement, terms };
}

function formatLiveContextText(ctx) {
  const lines = [];

  if (ctx.summary) {
    lines.push(
      `Ringkasan Inventaris: ${ctx.summary.total_produk} produk aktif, ${ctx.summary.total_kategori} kategori, ${ctx.summary.stok_menipis} produk stok di bawah minimum (${ctx.summary.stok_habis} stok habis/0).`
    );
  }

  if (ctx.suppliers.length > 0) {
    lines.push(
      `Supplier Terdaftar (${ctx.suppliers.length}): ` +
        ctx.suppliers.map((s) => `${s.name} (lead time ${s.lead_time_days || 2} hari)`).join('; ')
    );
  }

  if (ctx.lowStock.length > 0) {
    lines.push('Top 10 Produk Stok Di Bawah Minimum:');
    for (const p of ctx.lowStock) {
      lines.push(
        `- ${p.id} ${p.name}: stok ${p.stok_saat_ini} ${p.sell_unit} (min ${p.min_stock}, safety ${p.safety_stock})`
      );
    }
  }

  if (ctx.expiring.length > 0) {
    lines.push('Top 5 Batch Mendekati/Lewat Kedaluwarsa (<= 90 hari, prioritas FEFO):');
    for (const b of ctx.expiring) {
      lines.push(
        `- ${b.product_id} ${b.name}: sisa ${b.current_qty} ${b.unit}, ED ${b.expiry_date}`
      );
    }
  }

  if (ctx.matchedProducts.length > 0) {
    lines.push(`Hasil Pencarian Produk Sesuai Pertanyaan (${ctx.terms.join(', ')}):`);
    for (const p of ctx.matchedProducts) {
      lines.push(
        `- ${p.id} ${p.name} [${p.kategori}]: stok ${p.stok_saat_ini} ${p.sell_unit}, harga jual ${formatRupiah(p.sell_price)}, min ${p.min_stock}, ED terdekat ${p.ed_terdekat || '-'}`
      );
    }
  }

  if (ctx.procurement && ctx.procurement.summary) {
    const s = ctx.procurement.summary;
    lines.push(
      `Saran Order AI (${ctx.procurement.active_model}, sumber: ${ctx.procurement.source}, tanggal prediksi: ${ctx.procurement.tanggal_prediksi}): ` +
        `kritis=${s.kritis}, perlu_pesan=${s.perlu_pesan}, aman=${s.aman}, total rekomendasi beli=${s.total_rekomendasi_beli} unit.`
    );
    const aiCritical = (ctx.procurement.data || [])
      .filter((r) => r.status_restock === 'Order Now')
      .slice(0, 5);
    if (aiCritical.length > 0) {
      lines.push('Contoh Produk Status Order Now (Prediksi AI CatBoost 3 Hari):');
      for (const r of aiCritical) {
        lines.push(
          `- ${r.id_produk} ${r.nama_produk}: stok ${r.stok_saat_ini} ${r.satuan}, P50=${r.demand_3d_p50}, P80=${r.buffer_3d_p80}, saran beli=${r.rekomendasi_beli} ${r.satuan} (${r.segmen})`
        );
      }
    }
  }

  return lines.length > 0 ? lines.join('\n') : 'Tidak ada data live yang berhasil diambil saat ini.';
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  const raw = history.slice(-6).map((item) => {
    const role = item?.role === 'assistant' || item?.role === 'model' ? 'model' : 'user';
    const text = String(item?.content ?? item?.text ?? '').trim();
    return { role, text };
  }).filter((item) => item.text.length > 0);

  // Pastikan dimulai dari 'user' dan bergantian rapi, berakhir di 'model' sebelum turn user baru
  const cleaned = [];
  for (const item of raw) {
    if (cleaned.length === 0 && item.role !== 'user') continue;
    if (cleaned.length > 0 && cleaned[cleaned.length - 1].role === item.role) {
      cleaned[cleaned.length - 1].text += `\n${item.text}`;
    } else {
      cleaned.push(item);
    }
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1].role !== 'model') {
    cleaned.pop();
  }
  return cleaned;
}

async function callGemini({ question, contextText, history }) {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GENAI_API_KEY || '').trim();
  if (!apiKey) return null;

  const model = GEMINI_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const contents = [
    ...sanitizeHistory(history).map((h) => ({
      role: h.role,
      parts: [{ text: h.text }],
    })),
    {
      role: 'user',
      parts: [
        {
          text: `DATA LIVE DATABASE:\n${contextText}\n\nPERTANYAAN PENGGUNA:\n${question}`,
        },
      ],
    },
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        generationConfig: {
          maxOutputTokens: 1024,
        },
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let payload = null;
    try {
      payload = rawText ? JSON.parse(rawText) : null;
    } catch {
      payload = null;
    }

    if (!res.ok) {
      const msg = payload?.error?.message || res.statusText || 'Unknown error';
      throw new Error(`Gemini API gagal (${res.status}): ${msg}`);
    }

    const parts = payload?.candidates?.[0]?.content?.parts || [];
    const reply = parts
      .filter((p) => typeof p?.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('')
      .trim();

    if (!reply) {
      throw new Error('Gemini API mengembalikan respons kosong.');
    }

    return { reply, model };
  } finally {
    clearTimeout(timer);
  }
}

function buildFallbackReply(question, ctx) {
  const q = question.toLowerCase();

  if (ctx.matchedProducts.length > 0 && !q.includes('stok masuk') && !q.includes('stok keluar')) {
    const rows = ctx.matchedProducts
      .slice(0, 5)
      .map(
        (p) =>
          `• ${p.id} ${p.name}: stok ${p.stok_saat_ini} ${p.sell_unit} (min ${p.min_stock}, ${formatRupiah(p.sell_price)}, ED terdekat ${p.ed_terdekat || '-'})`
      )
      .join('\n');
    return `Berikut data produk yang cocok dari database saat ini:\n${rows}`;
  }

  if (q.includes('stok masuk') || q.includes('ocr') || q.includes('nota') || q.includes('faktur')) {
    return (
      'Untuk mencatat stok masuk: buka menu Stok Masuk → isi manual (pilih Produk, Supplier, Jumlah Masuk > 0, dan Tanggal Kedaluwarsa) ' +
      'atau gunakan fitur Scan Nota OCR untuk membaca foto faktur pembelian secara otomatis, lalu tinjau dan klik Simpan.'
    );
  }

  if (q.includes('stok keluar') || q.includes('rusak') || q.includes('fefo')) {
    return (
      'Untuk mencatat stok keluar: buka menu Stok Keluar → pilih Produk → pilih alasan (penjualan, kedaluwarsa, rusak, atau penyesuaian) → isi Jumlah Keluar dan Keterangan → klik Simpan. ' +
      'Sistem otomatis memotong batch berdasarkan metode FEFO (kedaluwarsa terdekat keluar dulu).'
    );
  }

  if (q.includes('kedaluwarsa') || q.includes('kadaluarsa') || q.includes('expired') || q.includes('exp')) {
    if (ctx.expiring.length > 0) {
      const list = ctx.expiring
        .map((b) => `• ${b.product_id} ${b.name}: ${b.current_qty} ${b.unit} (ED ${b.expiry_date})`)
        .join('\n');
      return `Batch yang paling dekat/lewat kedaluwarsa (prioritas FEFO):\n${list}`;
    }
    return 'Saat ini tidak ditemukan batch aktif yang kedaluwarsa dalam 90 hari ke depan.';
  }

  if (q.includes('supplier') || q.includes('pbf') || q.includes('lead time')) {
    if (ctx.suppliers.length > 0) {
      const list = ctx.suppliers
        .slice(0, 10)
        .map((s) => `• ${s.name} (lead time ${s.lead_time_days || 2} hari)`)
        .join('\n');
      return `Daftar supplier terdaftar:\n${list}`;
    }
    return 'Daftar supplier dan estimasi lead time dapat dikelola di menu Data Supplier.';
  }

  if (PROCUREMENT_INTENT_PATTERN.test(q)) {
    const base =
      'Saran Order kini memakai model AI v2.0-custom-split-hybrid dengan horizon 3 hari (H+1 s.d. H+3). ' +
      'Status Kritis (Order Now) aktif saat stok <= round(P50) dengan saran beli ceil(P80 − stok); ' +
      'Perlu Pesan (Monitor) saat di antara P50 dan P80 (atau SKU jarang laku berstok 0); Aman (Sufficient) saat stok > round(P80). ' +
      'Catatan: WAPE 13,33% merupakan metrik agregat harian toko (589 SKU), bukan akurasi per SKU.';
    if (ctx.procurement?.summary) {
      const s = ctx.procurement.summary;
      return `${base}\n\nRingkasan saat ini: ${s.kritis} kritis, ${s.perlu_pesan} perlu pesan, ${s.aman} aman (total saran beli ${s.total_rekomendasi_beli} unit).`;
    }
    return base;
  }

  if (q.includes('menipis') || q.includes('habis') || q.includes('dasbor') || q.includes('garis merah')) {
    if (ctx.lowStock.length > 0) {
      const list = ctx.lowStock
        .slice(0, 5)
        .map((p) => `• ${p.id} ${p.name}: ${p.stok_saat_ini} ${p.sell_unit} (min ${p.min_stock})`)
        .join('\n');
      return `Saat ini ada ${ctx.summary?.stok_menipis ?? ctx.lowStock.length} produk di bawah stok minimum. 5 teratas:\n${list}`;
    }
    return 'Garis merah menandakan produk memiliki stok di bawah batas minimum atau berstatus Kritis. Cek daftar lengkapnya di Dasbor Utama atau menu Data Produk.';
  }

  if (q.includes('riwayat') || q.includes('csv') || q.includes('export') || q.includes('ekspor')) {
    return 'Buka menu Riwayat untuk melihat gabungan mutasi stok masuk, penjualan, dan stok keluar penyesuaian, lalu klik tombol Ekspor CSV untuk mengunduh log.';
  }

  const totalInfo = ctx.summary
    ? ` Saat ini terdapat ${ctx.summary.total_produk} produk aktif (${ctx.summary.stok_menipis} di bawah stok minimum).`
    : '';
  return (
    'Saya dapat membantu seputar Dasbor Utama, Data Produk, Stok Masuk (termasuk Scan Nota OCR), Stok Keluar (FEFO), ' +
    `Riwayat & ekspor CSV, Saran Order AI (horizon 3 hari), serta Data Supplier.${totalInfo}`
  );
}

async function answerChatbot({ question, history = [], getProcurementSnapshot } = {}) {
  const cleanQuestion = String(question || '').trim().slice(0, MAX_QUESTION_LENGTH);
  const suggestedQuestions = pickSuggestedQuestions(cleanQuestion);

  if (isOutOfScope(cleanQuestion)) {
    return {
      status: 'ok',
      reply:
        'Maaf, pertanyaan tersebut di luar cakupan asisten operasional inventaris Apotek Afhiat Farma (atau menyangkut diagnosis/resep medis pribadi yang harus dikonsultasikan ke dokter/apoteker). ' +
        'Silakan tanyakan seputar stok obat, produk, supplier, Scan Nota OCR, FEFO, riwayat, atau Saran Order AI.',
      source: 'out_of_scope_fallback',
      suggested_questions: suggestedQuestions,
    };
  }

  const ctx = await fetchLiveContext(cleanQuestion, getProcurementSnapshot);
  const contextText = formatLiveContextText(ctx);

  try {
    const geminiResult = await callGemini({
      question: cleanQuestion,
      contextText,
      history,
    });
    if (geminiResult) {
      return {
        status: 'ok',
        reply: geminiResult.reply,
        source: 'gemini_api',
        model: geminiResult.model,
        suggested_questions: suggestedQuestions,
      };
    }
  } catch (err) {
    console.warn('[Chatbot Fallback]', err.message);
  }

  return {
    status: 'ok',
    reply: buildFallbackReply(cleanQuestion, ctx),
    source: 'knowledge_base_fallback',
    suggested_questions: suggestedQuestions,
  };
}

module.exports = { answerChatbot };