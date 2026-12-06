const express = require('express');
const router = express.Router();
const { getInventoryAlerts, createStockAdjustment } = require('../controllers/inventoryController');

router.get('/alerts', getInventoryAlerts);
router.post('/adjustments', createStockAdjustment);

module.exports = router;