const { Worker } = require('bullmq');
const { createHmac } = require('crypto');
const pool = require('../db/pool');
const { createRedisConnection } = require('../queues/connection');
const { webhookTimeoutMs, maxDeliveryAttempts, baseRetryDelayMs } = require('../config/env');

async function processDelivery(job) {
  const { deliveryId } = job.data;
  const result = await pool.query(
    `SELECT d.id, d.event_id, d.endpoint_id, d.attempt_count, e.event_type, e.payload, ep.url, ep.secret, ep.is_active
     FROM webhook_deliveries d
     JOIN webhook_events e ON e.id = d.event_id
     JOIN webhook_endpoints ep ON ep.id = d.endpoint_id
     WHERE d.id = $1`, [deliveryId]
  );
  if (!result.rowCount) {
    console.warn(`[worker] Delivery ${deliveryId} no longer exists; skipping`);
    return;
  }
  const delivery = result.rows[0];
  if (!delivery.is_active) {
    await pool.query("UPDATE webhook_deliveries SET status = 'failed', last_error = 'Endpoint is inactive' WHERE id = $1", [deliveryId]);
    return;
  }

  const attemptResult = await pool.query(
    "UPDATE webhook_deliveries SET status = 'processing', attempt_count = attempt_count + 1, next_attempt_at = NULL WHERE id = $1 RETURNING attempt_count",
    [deliveryId]
  );
  const attemptNumber = attemptResult.rows[0].attempt_count;
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const body = JSON.stringify({ id: delivery.event_id, type: delivery.event_type, createdAt: new Date().toISOString(), data: delivery.payload });
  const signature = createHmac('sha256', delivery.secret).update(`${timestamp}.${body}`).digest('hex');
  const startedAt = Date.now();

  try {
    const response = await fetch(delivery.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'WebhookDeliveryService/1.0',
        'x-webhook-id': delivery.event_id,
        'x-webhook-delivery': deliveryId,
        'x-webhook-event': delivery.event_type,
        'x-webhook-timestamp': timestamp,
        'x-webhook-signature': `t=${timestamp},v1=${signature}`
      },
      body,
      signal: AbortSignal.timeout(webhookTimeoutMs)
    });
    const responseBody = (await response.text()).slice(0, 2000);
    const duration = Date.now() - startedAt;

    if (!response.ok) {
      const message = `Destination returned HTTP ${response.status}`;
      await recordAttempt({ deliveryId, attemptNumber, outcome: 'failure', responseStatus: response.status, responseBody, errorMessage: message, duration });
      await markFailure(deliveryId, message, attemptNumber, job.attemptsMade + 1 >= maxDeliveryAttempts, job.attemptsMade + 1, response.status, responseBody);
      throw new Error(message);
    }

    await recordAttempt({ deliveryId, attemptNumber, outcome: 'success', responseStatus: response.status, responseBody, duration });
    await pool.query(
      "UPDATE webhook_deliveries SET status = 'delivered', response_status = $2, response_body = $3, last_error = NULL, delivered_at = NOW(), next_attempt_at = NULL WHERE id = $1",
      [deliveryId, response.status, responseBody]
    );
    console.log(`[worker] Delivered ${deliveryId} on attempt ${attemptNumber} (${response.status})`);
  } catch (error) {
    if (error.message.startsWith('Destination returned HTTP')) throw error;
    const duration = Date.now() - startedAt;
    const message = error.name === 'TimeoutError' || error.name === 'AbortError' ? 'Destination request timed out' : error.message;
    await recordAttempt({ deliveryId, attemptNumber, outcome: 'failure', errorMessage: message, duration });
    await markFailure(deliveryId, message, attemptNumber, job.attemptsMade + 1 >= maxDeliveryAttempts, job.attemptsMade + 1, null, null);
    throw error;
  }
}

async function recordAttempt({ deliveryId, attemptNumber, outcome, responseStatus = null, responseBody = null, errorMessage = null, duration }) {
  await pool.query(
    `INSERT INTO delivery_attempts (delivery_id, attempt_number, outcome, response_status, response_body, error_message, duration_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [deliveryId, attemptNumber, outcome, responseStatus, responseBody, errorMessage, duration]
  );
}

async function markFailure(deliveryId, message, attemptNumber, finalAttempt, retryOrdinal, responseStatus, responseBody) {
  await pool.query(
    `UPDATE webhook_deliveries
     SET status = $2, last_error = $3, response_status = $4, response_body = $5,
         next_attempt_at = CASE WHEN $2 = 'retrying' THEN NOW() + ($6 * POWER(2, GREATEST($7 - 1, 0)) * INTERVAL '1 millisecond') ELSE NULL END
     WHERE id = $1`,
    [deliveryId, finalAttempt ? 'failed' : 'retrying', message, responseStatus, responseBody, baseRetryDelayMs, retryOrdinal]
  );
}

const worker = new Worker('webhook-deliveries', processDelivery, {
  connection: createRedisConnection(),
  concurrency: 5
});

worker.on('completed', (job) => console.log(`[worker] Job ${job.id} completed`));
worker.on('failed', (job, error) => console.error(`[worker] Job ${job?.id} failed: ${error.message}`));
worker.on('error', (error) => console.error('[worker] Worker error:', error));

console.log('[worker] Listening for webhook delivery jobs...');

async function shutdown() {
  console.log('[worker] Shutting down...');
  await worker.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
