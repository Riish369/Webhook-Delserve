const IORedis = require('ioredis');
const { redisHost, redisPort } = require('../config/env');

function createRedisConnection() {
  return new IORedis({ host: redisHost, port: redisPort, maxRetriesPerRequest: null });
}

module.exports = { createRedisConnection };
