import "dotenv/config";

const CAPACITY = Number(
    process.env.RATE_LIMIT_CAPACITY || 5
);

const REFILL_RATE = Number(
    process.env.RATE_LIMIT_REFILL_PER_SECOND || 1
);

if (
    !Number.isSafeInteger(CAPACITY) ||
    CAPACITY < 1 ||
    !Number.isFinite(REFILL_RATE) ||
    REFILL_RATE <= 0
) {
    throw new Error("Invalid rate limiter configuration");
}

const TOKEN_BUCKET_SCRIPT = `
    local key = KEYS[1]

    local capacity = tonumber(ARGV[1])
    local refillRate = tonumber(ARGV[2])

    -- Get the current Redis server time
    local time = redis.call("TIME")

    local now = tonumber(time[1]) * 1000
        + math.floor(tonumber(time[2]) / 1000)

    -- Read the existing bucket
    local bucket = redis.call(
        "HMGET", key, "tokens", "lastRefill"
    )

    local tokens = tonumber(bucket[1])
    local lastRefill = tonumber(bucket[2])

    -- Initialize a new bucket
    if tokens == nil or lastRefill == nil then
        tokens = capacity
        lastRefill = now
    end

    -- Refill tokens based on elapsed time
    local elapsed = math.max(
        0, now - lastRefill
    ) / 1000

    tokens = math.min(
        capacity,
        tokens + elapsed * refillRate
    )

    local allowed = 0
    local retryAfterMs = 0

    -- Consume one token if available
    if tokens >= 1 then
        tokens = tokens - 1
        allowed = 1
    else
        retryAfterMs = math.ceil(
            ((1 - tokens) / refillRate) * 1000
        )
    end

    -- Save updated bucket state
    redis.call(
        "HSET",
        key,
        "tokens", tostring(tokens),
        "lastRefill", tostring(
            math.max(now, lastRefill)
        )
    )

    -- Expire inactive buckets
    local ttl = math.ceil(
        (capacity / refillRate) * 1000
    )

    redis.call("PEXPIRE", key, ttl)

    return {allowed, retryAfterMs}
`;

export async function checkRateLimit(
    redis,
    destinationUrl
) {
    const hostname = new URL(destinationUrl)
        .hostname
        .toLowerCase()
        .replace(/\.$/, "");

    const key = `rate-limit:${hostname}`;

    const result = await redis.eval(
        TOKEN_BUCKET_SCRIPT,
        1,
        key,
        CAPACITY,
        REFILL_RATE
    );

    return {
        allowed: Number(result[0]) === 1,
        retryAfterMs: Number(result[1])
    };
}