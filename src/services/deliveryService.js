const pool = require('../db/pool');
const deliveryQueue = require('../queues/deliveryQueue');
const { newId } = require('../utils/ids');

async function getDelivery(deliveryId) {
  const result = await pool.query(
    `SELECT d.*, e.event_type, e.payload, ep.name AS endpoint_name, ep.url AS endpoint_url
     FROM webhook_deliveries d
     JOIN webhook_events e ON e.id = d.event_id
     JOIN webhook_endpoints ep ON ep.id = d.endpoint_id
     WHERE d.id = $1`, [deliveryId]
  );
  return result.rows[0] || null;
}

async function getDeliveryAttempts(deliveryId) {
  const result = await pool.query(
    'SELECT id, attempt_number, outcome, response_status, response_body, error_message, duration_ms, attempted_at FROM delivery_attempts WHERE delivery_id = $1 ORDER BY attempt_number ASC, id ASC',
    [deliveryId]
  );
  return result.rows;
}

async function listDeliveries({ status, limit = 50 }) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const values = [];
  let where = '';
  if (status) { values.push(status); where = 'WHERE d.status = $1'; }
  values.push(safeLimit);
  const result = await pool.query(
    `SELECT d.id, d.event_id, d.endpoint_id, d.status, d.attempt_count, d.response_status, d.last_error, d.next_attempt_at, d.delivered_at, d.created_at,
            e.event_type, ep.name AS endpoint_name
     FROM webhook_deliveries d
     JOIN webhook_events e ON e.id = d.event_id
     JOIN webhook_endpoints ep ON ep.id = d.endpoint_id
     ${where} ORDER BY d.created_at DESC LIMIT $${values.length}`,
    values
  );
  return result.rows;
}

async function retryDelivery(deliveryId) {
  const delivery = await getDelivery(deliveryId);
  if (!delivery) return { error: 'Delivery not found', status: 404 };
  if (delivery.status !== 'failed') return { error: `Only failed deliveries can be manually retried (current status: ${delivery.status})`, status: 409 };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query('SELECT status FROM webhook_deliveries WHERE id = $1 FOR UPDATE', [deliveryId]);
    if (!locked.rowCount || locked.rows[0].status !== 'failed') {
      await client.query('ROLLBACK');
      return { error: 'Delivery is no longer failed; refresh and try again', status: 409 };
    }
    await client.query("UPDATE webhook_deliveries SET status = 'queued', next_attempt_at = NULL, last_error = NULL WHERE id = $1", [deliveryId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  await deliveryQueue.add('deliver-webhook', { deliveryId }, { jobId: `${deliveryId}-manual-${newId()}` });
  return { deliveryId, status: 'queued' };
}

module.exports = { getDelivery, getDeliveryAttempts, listDeliveries, retryDelivery };
