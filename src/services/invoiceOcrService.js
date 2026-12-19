const Tesseract = require('tesseract.js');
const stringSimilarity = require('string-similarity');
const sharp = require('sharp');
const db = require('../config/db');

const OCR_LANG = process.env.OCR_LANG || 'ind';
const OCR_CACHE_PATH = process.env.OCR_CACHE_PATH || '/tmp';

let workerPromise = null;

/**
 * Inisialisasi ulang worker Tesseract (di-reuse antar request)
 */
async function getOcrWorker() {
  if (!workerPromise) {
    workerPromise = Tesseract.createWorker(OCR_LANG, 1, {
      cachePath: OCR_CACHE_PATH,
    }).catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

/**
 * Membersihkan, menajamkan, dan membatasi resolusi gambar faktur
 * agar proses Tesseract cepat dan hemat memori
 */
async function preprocessImage(imageBuffer) {
  const metadata = await sharp(imageBuffer).metadata();

  let pipeline = sharp(imageBuffer)
    .rotate() // Auto-rotate sesuai orientasi EXIF foto HP
    .grayscale() // Ubah ke hitam-putih abu-abu
    .normalize() // Tingkatkan kontras teks vs latar belakang
    .sharpen(); // Pertajam tepi huruf

  if (metadata.width && metadata.width > 1200) {
    // Perkecil foto resolusi besar agar OCR tidak lambat
    pipeline = pipeline.resize({ width: 1200, withoutEnlargement: true });
  } else if (metadata.width && metadata.width < 900) {
    // Perbesar gambar kecil secukupnya agar huruf tetap terbaca
    pipeline = pipeline.resize({ width: 1200, withoutEnlargement: false });
  }

  return pipeline.jpeg({ quality: 88 }).toBuffer();
}

/**
 * Mengekstrak teks mentah dari gambar faktur menggunakan Tesseract.js
 */
async function extractTextFromImage(imageBuffer) {
  const cleanedBuffer = await preprocessImage(imageBuffer);
  const worker = await getOcrWorker();

  const { data } = await worker.recognize(cleanedBuffer);
  return data.text || '';
}

/**
 * Mem-parsing teks mentah faktur menjadi metadata & daftar item obat
 * serta mencocokkannya dengan tabel products di database
 */
async function parseAndMatchInvoice(rawText) {
  const lines = rawText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 2);

  let invoiceNumber = '';
  let invoiceDate = new Date().toISOString().split('T')[0];
  let supplierName = '';

  for (const line of lines.slice(0, 12)) {
    const invMatch = line.match(/(?:no\.?\s*faktur|invoice|inv|no\.?)\s*[:\-]?\s*([A-Z0-9\-\/]+)/i);
    if (invMatch && !invoiceNumber) {
      invoiceNumber = invMatch[1].trim();
    }

    const dateMatch = line.match(/(\d{2}[\/\-]\d{2}[\/\-]\d{4}|\d{4}[\/\-]\d{2}[\/\-]\d{2})/);
    if (dateMatch) {
      const rawDate = dateMatch[1].replace(/\//g, '-');
      const parts = rawDate.split('-');
      if (parts[0].length === 2) {
        invoiceDate = `${parts[2]}-${parts[1]}-${parts[0]}`;
      } else {
        invoiceDate = rawDate;
      }
    }

    if (!supplierName && /\b(PT\.?|CV\.?|PBF)\b/i.test(line)) {
      supplierName = line;
    }
  }

  const [products] = await db.query(
    'SELECT id, name, sell_unit, buy_unit, pack_content, sell_price FROM products WHERE is_active = TRUE'
  );
  const productNames = products.map((p) => p.name.toLowerCase());

  const items = [];
  for (const line of lines) {
    if (
      /^(no|nama|barang|obat|qty|jumlah|harga|diskon|total|ppn|subtotal|terbilang|hormat|penerima)/i.test(
        line
      )
    ) {
      continue;
    }

    const itemMatch = line.match(
      /^([A-Za-z0-9\s\.\-\(\)\/%]+?)\s+(\d+)\s+(box|botol|strip|pcs|tube|fls|amp|vial|dus|sachet|tablet|kapsul)?\s*([\d\.,]+)?/i
    );

    if (itemMatch) {
      const detectedName = itemMatch[1].trim();
      const qty = parseInt(itemMatch[2], 10) || 1;
      const unit = (itemMatch[3] || 'Box').trim();
      const rawPrice = itemMatch[4]
        ? itemMatch[4].replace(/[\.,](?=\d{3})/g, '').replace(',', '.')
        : '0';
      const unitPrice = parseFloat(rawPrice) || 0;

      if (detectedName.length < 4 || /^\d+$/.test(detectedName)) continue;

      let matchedProduct = null;
      let matchScore = 0;

      if (productNames.length > 0) {
        const bestMatch = stringSimilarity.findBestMatch(detectedName.toLowerCase(), productNames);
        matchScore = bestMatch.bestMatch.rating;
        if (matchScore >= 0.45) {
          matchedProduct = products[bestMatch.bestMatchIndex];
        }
      }

      items.push({
        detected_name: detectedName,
        matched_product: matchedProduct,
        match_confidence: Math.round(matchScore * 100),
        is_new_product: !matchedProduct,
        quantity: qty,
        unit: matchedProduct ? matchedProduct.buy_unit : unit,
        buy_price: unitPrice,
        expiry_date: '2028-12-31',
      });
    }
  }

  return {
    supplier_name: supplierName,
    invoice_number: invoiceNumber,
    invoice_date: invoiceDate,
    raw_text: rawText,
    items,
  };
}

module.exports = {
  extractTextFromImage,
  parseAndMatchInvoice,
};