require('dotenv').config();

module.exports = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://webhook_user:webhook_password@localhost:5432/webhooks',
  redisHost: process.env.REDIS_HOST || 'localhost',
  redisPort: Number(process.env.REDIS_PORT || 6379),
  webhookTimeoutMs: Number(process.env.WEBHOOK_TIMEOUT_MS || 10000),
  maxDeliveryAttempts: Number(process.env.MAX_DELIVERY_ATTEMPTS || 5),
  baseRetryDelayMs: Number(process.env.BASE_RETRY_DELAY_MS || 2000)
};
