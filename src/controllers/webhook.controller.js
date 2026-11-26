import { webhookQueue } from "../queues/webhook.queue.js";

export async function dispatchWebhook(req, res) {
    try {
        const { destinationUrl, eventId, payload } = req.body;

        const job = await webhookQueue.add("dispatch", {
            destinationUrl,
            eventId,
            payload
        });

        return res.status(202).json({
            status: "queued",
            jobId: job.id
        });

    } catch (error) {
        console.error("Failed to queue webhook:", error.message);

        return res.status(503).json({
            status: "error",
            message: "Unable to queue webhook"
        });
    }
}