const express = require('express');
const { createEvent } = require('../services/eventService');
const router = express.Router();

router.post('/', async (req, res, next) => {
  try {
    const result = await createEvent({ eventType: req.body.eventType, payload: req.body.payload, endpointIds: req.body.endpointIds });
    res.status(202).json({ message: 'Event accepted for delivery', ...result });
  } catch (error) { next(error); }
});

module.exports = router;
