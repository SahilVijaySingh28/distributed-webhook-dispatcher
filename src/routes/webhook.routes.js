import express from "express";
import { dispatchWebhook } from "../controllers/webhook.controller.js";
import { validateWebhook } from "../middlewares/validation.js";

const router = express.Router();

router.post("/dispatch", validateWebhook, dispatchWebhook);

export default router;