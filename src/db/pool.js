const { Pool } = require('pg');
const { databaseUrl } = require('../config/env');

const pool = new Pool({ connectionString: databaseUrl, max: 10 });
pool.on('error', (error) => console.error('[database] Unexpected pool error:', error));

module.exports = pool;
