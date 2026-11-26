const { randomBytes } = require('crypto');
const pool = require('../db/pool');
const { newId } = require('../utils/ids');
const { isValidHttpUrl } = require('../utils/validation');

async function createEndpoint({ name, url }) {
  if (!name || typeof name !== 'string' || name.trim().length > 120) {
    const error = new Error('name is required and must be 120 characters or fewer'); error.status = 400; throw error;
  }
  if (!url || !isValidHttpUrl(url)) {
    const error = new Error('url must be a valid HTTP or HTTPS URL'); error.status = 400; throw error;
  }
  const id = newId();
  const secret = `whsec_${randomBytes(24).toString('hex')}`;
  const result = await pool.query(
    'INSERT INTO webhook_endpoints (id, name, url, secret) VALUES ($1, $2, $3, $4) RETURNING id, name, url, is_active, created_at',
    [id, name.trim(), url, secret]
  );
  return { ...result.rows[0], secret };
}

async function listEndpoints() {
  const result = await pool.query(
    'SELECT id, name, url, is_active, created_at FROM webhook_endpoints ORDER BY created_at DESC'
  );
  return result.rows;
}

async function deleteEndpoint(id) {
  const result = await pool.query('DELETE FROM webhook_endpoints WHERE id = $1 RETURNING id', [id]);
  return result.rowCount > 0;
}

module.exports = { createEndpoint, listEndpoints, deleteEndpoint };
