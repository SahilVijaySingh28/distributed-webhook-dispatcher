import { z } from "zod";

export const webhookSchema = z.object({
    destinationUrl: z.string().url().refine(
        (url) => /^https?:\/\//i.test(url),
        {
            message: "Destination URL must use HTTP or HTTPS"
        }
    ),

    eventId: z.string().trim().min(1, {
        message: "Event ID is required"
    }),

    payload: z.record(z.string(), z.unknown())
});

export function validateWebhook(req, res, next) {
    const result = webhookSchema.safeParse(req.body);

    if (!result.success) {
        return res.status(400).json({
            status: "error",
            message: "Validation failed",
            errors: result.error.issues.map((issue) => ({
                field: issue.path.join("."),
                message: issue.message
            }))
        });
    }

    req.body = result.data;

    next();
}