const { Queue } = require('bullmq');
const { createRedisConnection } = require('./connection');

const deliveryQueue = new Queue('webhook-deliveries', {
  connection: createRedisConnection(),
  defaultJobOptions: {
    attempts: Number(process.env.MAX_DELIVERY_ATTEMPTS || 5),
    backoff: { type: 'exponential', delay: Number(process.env.BASE_RETRY_DELAY_MS || 2000) },
    removeOnComplete: { age: 86400, count: 1000 },
    removeOnFail: { age: 604800, count: 5000 }
  }
});

module.exports = deliveryQueue;
