import express from "express";
import "dotenv/config";

import webhookRoutes from "./routes/webhook.routes.js";
import { webhookWorker } from "./workers/webhook.worker.js";

const app = express();

app.use(express.json({ limit: "100kb" }));

const PORT = process.env.PORT || 3000;

app.get("/", (req, res) => {
    res.status(200).json({
        message: "Distributed Webhook Dispatcher",
        status: "running"
    });
});

app.use("/api/webhooks", webhookRoutes);

app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") {
        return res.status(400).json({
            status: "error",
            message: "Invalid JSON body"
        });
    }

    if (err.type === "entity.too.large") {
        return res.status(413).json({
            status: "error",
            message: "Request body is too large"
        });
    }

    console.error("Server error:", err.message);

    return res.status(500).json({
        status: "error",
        message: "Internal server error"
    });
});

webhookWorker.on("ready", () => {
    console.log("Webhook worker is ready");
});

app.listen(PORT, "127.0.0.1", () => {
    console.log(`Server running on port ${PORT}`);
});