const express = require('express');
const router = express.Router();
const { getInventoryAlerts, createStockAdjustment } = require('../controllers/inventoryController');
const { verifyToken, requireAdmin } = require('../middlewares/authMiddleware');

router.get('/alerts', verifyToken, getInventoryAlerts);
router.post('/adjustments', verifyToken, requireAdmin, createStockAdjustment);

module.exports = router;