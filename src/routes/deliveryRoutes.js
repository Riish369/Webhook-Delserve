const express = require('express');
const { getDelivery, getDeliveryAttempts, listDeliveries, retryDelivery } = require('../services/deliveryService');
const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const allowed = ['queued', 'processing', 'retrying', 'delivered', 'failed'];
    if (req.query.status && !allowed.includes(req.query.status)) return res.status(400).json({ error: `status must be one of: ${allowed.join(', ')}` });
    res.json({ deliveries: await listDeliveries({ status: req.query.status, limit: req.query.limit }) });
  } catch (error) { next(error); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const delivery = await getDelivery(req.params.id);
    if (!delivery) return res.status(404).json({ error: 'Delivery not found' });
    const attempts = await getDeliveryAttempts(req.params.id);
    res.json({ delivery, attempts });
  } catch (error) { next(error); }
});

router.post('/:id/retry', async (req, res, next) => {
  try {
    const result = await retryDelivery(req.params.id);
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(202).json({ message: 'Manual retry queued', ...result });
  } catch (error) { next(error); }
});

module.exports = router;
