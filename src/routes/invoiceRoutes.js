const express = require('express');
const multer = require('multer');
const { scanInvoice, confirmInvoice } = require('../controllers/invoiceController');

const router = express.Router();

// Simpan unggahan di memory buffer (maksimal 5 MB)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.post('/scan', upload.single('invoice_image'), scanInvoice);
router.post('/confirm', confirmInvoice);

module.exports = router;