const express = require('express');
const helmet = require('helmet');
const pool = require('./db/pool');
const deliveryQueue = require('./queues/deliveryQueue');
const { port } = require('./config/env');
const endpointRoutes = require('./routes/endpointRoutes');
const eventRoutes = require('./routes/eventRoutes');
const deliveryRoutes = require('./routes/deliveryRoutes');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();
app.use(helmet());
app.use(express.json({ limit: '1mb' }));

app.get('/health', async (req, res, next) => {
  try {
    await pool.query('SELECT 1');
    await deliveryQueue.client;
    res.json({ status: 'ok', service: 'webhook-delivery-api', database: 'connected', queue: 'connected' });
  } catch (error) { next(error); }
});

app.use('/api/endpoints', endpointRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/deliveries', deliveryRoutes);

// Local development receiver: use http://api:3000/dev/receiver as a test endpoint in Docker.
app.post('/dev/receiver', async (req, res, next) => {
  try {
    const result = await pool.query(
      'INSERT INTO received_webhooks (headers, body) VALUES ($1, $2) RETURNING id, received_at',
      [req.headers, req.body]
    );
    res.status(200).json({ received: true, receiverId: result.rows[0].id, receivedAt: result.rows[0].received_at });
  } catch (error) { next(error); }
});

app.get('/dev/receiver', async (req, res, next) => {
  try {
    const result = await pool.query('SELECT id, headers, body, received_at FROM received_webhooks ORDER BY id DESC LIMIT 50');
    res.json({ receivedWebhooks: result.rows });
  } catch (error) { next(error); }
});

app.use(notFound);
app.use(errorHandler);

const server = app.listen(port, () => console.log(`[api] Listening on port ${port}`));

async function shutdown() {
  console.log('[api] Shutting down...');
  server.close();
  await deliveryQueue.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
