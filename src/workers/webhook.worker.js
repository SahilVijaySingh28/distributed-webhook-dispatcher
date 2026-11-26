import {
    Worker,
    UnrecoverableError,
    DelayedError
} from "bullmq";

import axios from "axios";

import { createRedisConnection } from "../config/redis.js";
import { QUEUE_NAME } from "../queues/webhook.queue.js";
import { logDelivery } from "../utils/logger.js";
import { checkRateLimit } from "../services/rateLimiter.js";

const workerConnection = createRedisConnection(true);

const TIMEOUT = Number(
    process.env.WEBHOOK_TIMEOUT_MS || 15000
);

export const webhookWorker = new Worker(
    QUEUE_NAME,

    async (job, token) => {

        const {
            destinationUrl,
            eventId,
            payload
        } = job.data;

        // Check the destination rate limit
        const rateLimit = await checkRateLimit(
            workerConnection,
            destinationUrl
        );

        // Delay the job if no token is available
        if (!rateLimit.allowed) {

            const delay = Math.max(
                rateLimit.retryAfterMs,
                100
            );

            console.log(JSON.stringify({
                timestamp: new Date().toISOString(),
                jobId: job.id,
                eventId,
                status: "rate_limited",
                retryAfterMs: delay
            }));

            await job.moveToDelayed(
                Date.now() + delay,
                token
            );

            throw new DelayedError();
        }

        // Actual delivery attempt starts here
        const attempt = job.attemptsMade + 1;

        const maxAttempts = job.opts.attempts || 1;

        const startTime = Date.now();
        console.log(JSON.stringify({
        timestamp: new Date().toISOString(),
        jobId: job.id,
        eventId,
        attempt,
        status: "delivery_started"
        }));

        let response;

        try {

            response = await axios.post(
                destinationUrl,
                payload,
                {
                    headers: {
                        "Content-Type": "application/json"
                    },

                    timeout: TIMEOUT,

                    signal: AbortSignal.timeout(TIMEOUT),

                    maxRedirects: 0,

                    validateStatus: () => true
                }
            );

        } catch (error) {

            const isTimeout =
                error.code === "ECONNABORTED" ||
                error.code === "ETIMEDOUT" ||
                error.code === "ERR_CANCELED";

            const shouldRetry =
                isTimeout && attempt < maxAttempts;

            const errorMessage = isTimeout
                ? "Webhook request timed out"
                : "Webhook request failed";

            logDelivery({
                jobId: job.id,
                eventId,
                attempt,
                maxAttempts,
                responseCode: null,
                status: shouldRetry
                    ? "retrying"
                    : "failed",
                error: errorMessage,
                durationMs: Date.now() - startTime
            });

            if (shouldRetry) {
                throw new Error(errorMessage);
            }

            throw new UnrecoverableError(
                errorMessage
            );
        }

        const statusCode = response.status;

        // Successful delivery
        if (statusCode >= 200 && statusCode < 300) {

            logDelivery({
                jobId: job.id,
                eventId,
                attempt,
                maxAttempts,
                responseCode: statusCode,
                status: "success",
                durationMs: Date.now() - startTime
            });

            return {
                eventId,
                status: "success",
                responseCode: statusCode
            };
        }

        // Retryable HTTP errors
        const isRetryable =
            statusCode === 429 ||
            (statusCode >= 500 && statusCode <= 599);

        const shouldRetry =
            isRetryable && attempt < maxAttempts;

        logDelivery({
            jobId: job.id,
            eventId,
            attempt,
            maxAttempts,
            responseCode: statusCode,
            status: shouldRetry
                ? "retrying"
                : "failed",
            error: `HTTP ${statusCode}`,
            durationMs: Date.now() - startTime
        });

        if (shouldRetry) {
            throw new Error(`HTTP ${statusCode}`);
        }

        throw new UnrecoverableError(
            `HTTP ${statusCode}`
        );
    },

    {
        connection: workerConnection,
        concurrency: 5
    }
);

webhookWorker.on("error", (error) => {
    console.error(
        "Worker error:",
        error.message
    );
});