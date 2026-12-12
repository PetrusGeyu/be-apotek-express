const express = require('express');
const router = express.Router();
const {
  getAllProducts,
  getProductBatches,
  createProduct,
  updateProduct,
  deleteProduct,
} = require('../controllers/productController');

const { verifyToken, requireAdmin } = require('../middlewares/authMiddleware');

router.get('/', getAllProducts);
router.get('/:id/batches', getProductBatches);
router.post('/', verifyToken, requireAdmin, createProduct);
router.put('/:id', verifyToken, requireAdmin, updateProduct);
router.delete('/:id', verifyToken, requireAdmin, deleteProduct);
module.exports = router;