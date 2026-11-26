const express = require('express');
const { createEndpoint, listEndpoints, deleteEndpoint } = require('../services/endpointService');
const router = express.Router();

router.post('/', async (req, res, next) => {
  try { const endpoint = await createEndpoint(req.body); res.status(201).json({ message: 'Endpoint created. Save the secret now; it will not be shown again.', endpoint }); }
  catch (error) { next(error); }
});

router.get('/', async (req, res, next) => {
  try { res.json({ endpoints: await listEndpoints() }); } catch (error) { next(error); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await deleteEndpoint(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Endpoint not found' });
    res.json({ message: 'Endpoint deleted' });
  } catch (error) { next(error); }
});

module.exports = router;
