import Redis from "ioredis";
import "dotenv/config";

if (!process.env.REDIS_URL) {
    throw new Error("REDIS_URL is not configured");
}

export function createRedisConnection(isWorker = false) {
    const connection = new Redis(process.env.REDIS_URL, {
        maxRetriesPerRequest: isWorker ? null : 1,
        connectTimeout: 10000
    });

    connection.on("error", (error) => {
        console.error("Redis connection error:", error.message);
    });

    return connection;
}