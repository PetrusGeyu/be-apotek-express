const express = require('express');
const multer = require('multer');
const router = express.Router();
const { scanInvoice, confirmInvoice } = require('../controllers/invoiceController');
const { verifyToken } = require('../middlewares/authMiddleware');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.post('/scan', verifyToken, upload.single('invoice_image'), scanInvoice);
router.post('/confirm', verifyToken, confirmInvoice);

module.exports = router;