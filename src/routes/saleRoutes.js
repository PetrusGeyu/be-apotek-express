const express = require('express');
const router = express.Router();
const { createSale, getAllSales } = require('../controllers/saleController');

router.get('/', getAllSales);
router.post('/', createSale);

module.exports = router;