const express = require('express');
const router = express.Router();
const { getAllProducts, getProductBatches } = require('../controllers/productController');

router.get('/', getAllProducts);
router.get('/:id/batches', getProductBatches);

module.exports = router;