export function logDelivery({
    jobId,
    eventId,
    attempt,
    maxAttempts,
    responseCode,
    status,
    error = null,
    durationMs
}) {
    const retryDelayMs =
        status === "retrying"
            ? 2000 * Math.pow(2, attempt - 1)
            : null;

    const log = {
        timestamp: new Date().toISOString(),
        jobId,
        eventId,
        attempt,
        maxAttempts,
        responseCode,
        status,
        error,
        durationMs,
        retryDelayMs
    };

    console.log(JSON.stringify(log));
}