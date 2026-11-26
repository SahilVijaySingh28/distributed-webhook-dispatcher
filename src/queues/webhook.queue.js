import { Queue } from "bullmq";
import { createRedisConnection } from "../config/redis.js";

export const QUEUE_NAME = "webhooks";

export const queueConnection = createRedisConnection();

export const webhookQueue = new Queue(QUEUE_NAME, {
    connection: queueConnection,

    defaultJobOptions: {
        attempts: 4,

        backoff: {
            type: "exponential",
            delay: 2000
        }
    }
});

webhookQueue.on("error", (error) => {
    console.error("Webhook queue error:", error.message);
});