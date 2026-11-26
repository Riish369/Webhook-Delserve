const pool = require('../db/pool');
const deliveryQueue = require('../queues/deliveryQueue');
const { newId } = require('../utils/ids');

async function createEvent({ eventType, payload, endpointIds }) {
  if (!eventType || typeof eventType !== 'string' || eventType.length > 160) {
    const error = new Error('eventType is required and must be 160 characters or fewer'); error.status = 400; throw error;
  }
  if (payload === undefined || payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    const error = new Error('payload must be a JSON object'); error.status = 400; throw error;
  }
  if (endpointIds !== undefined && (!Array.isArray(endpointIds) || endpointIds.some((id) => typeof id !== 'string'))) {
    const error = new Error('endpointIds must be an array of endpoint IDs'); error.status = 400; throw error;
  }

  const client = await pool.connect();
  const eventId = newId();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO webhook_events (id, event_type, payload) VALUES ($1, $2, $3)', [eventId, eventType, payload]);
    const endpointResult = endpointIds && endpointIds.length
      ? await client.query('SELECT id FROM webhook_endpoints WHERE is_active = TRUE AND id = ANY($1::uuid[])', [endpointIds])
      : await client.query('SELECT id FROM webhook_endpoints WHERE is_active = TRUE');

    if (endpointIds && endpointIds.length && endpointResult.rowCount !== new Set(endpointIds).size) {
      const error = new Error('One or more endpoint IDs do not exist or are inactive'); error.status = 400; throw error;
    }

    const deliveryIds = [];
    for (const endpoint of endpointResult.rows) {
      const deliveryId = newId();
      await client.query(
        'INSERT INTO webhook_deliveries (id, event_id, endpoint_id, status) VALUES ($1, $2, $3, $4)',
        [deliveryId, eventId, endpoint.id, 'queued']
      );
      deliveryIds.push(deliveryId);
    }
    await client.query('COMMIT');

    for (const deliveryId of deliveryIds) {
      await deliveryQueue.add('deliver-webhook', { deliveryId }, { jobId: deliveryId });
    }
    return { eventId, deliveriesQueued: deliveryIds.length, deliveryIds };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { createEvent };
