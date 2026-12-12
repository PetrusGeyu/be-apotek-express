const express = require('express');
const router = express.Router();
const { createSale, getSales } = require('../controllers/saleController');
const { verifyToken } = require('../middlewares/authMiddleware');

router.get('/', verifyToken, getSales);
router.post('/', verifyToken, createSale);

module.exports = router;