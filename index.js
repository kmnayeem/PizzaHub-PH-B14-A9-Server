import "dotenv/config";
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./src/auth.js";
import { connectMongo, mongoClient } from "./src/db.js";
import { rateLimit } from "./src/middleware/rateLimit.js";
import { uploadHandler, uploadMiddleware } from "./src/routes/upload.js";
import usersRouter from "./src/routes/users.js";
import productsRouter from "./src/routes/products.js";
import ordersRouter from "./src/routes/orders.js";
import dashboardRouter from "./src/routes/dashboard.js";
import adminRouter from "./src/routes/admin.js";
import stripeRouter from "./src/routes/stripe.js";
import { getAllowedOrigins } from "./src/utils/helpers.js";

const app = express();
const port = Number(process.env.PORT) || 8000;

app.disable("x-powered-by");
app.set("trust proxy", 1);

const allowedOrigins = getAllowedOrigins();

app.use(
    cors({
        origin(origin, callback) {
            if (!origin) return callback(null, true);
            const normalized = origin.replace(/\/$/, "");
            return callback(null, allowedOrigins.includes(normalized));
        },
        credentials: true,
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
    })
);

app.use(async (req, res, next) => {
    try {
        await connectMongo();
        next();
    } catch (error) {
        console.error("MongoDB connection error:", error?.message || error);
        return res.status(503).json({
            success: false,
            message: "Database connection is temporarily unavailable.",
        });
    }
});

app.all("/api/auth/{*splat}", toNodeHandler(auth));

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

app.get("/", (req, res) => {
    res.json({ success: true, message: "PizzaHub server is running" });
});

app.get("/api/health", async (req, res) => {
    try {
        await mongoClient.db().command({ ping: 1 });
        res.json({
            success: true,
            status: "ok",
            service: "PizzaHub Express API",
        });
    } catch (error) {
        console.error("Health check error:", error?.message || error);
        res.status(503).json({
            success: false,
            status: "degraded",
            message: "Database is not reachable.",
        });
    }
});

const uploadLimiter = rateLimit({
    windowMs: 60_000,
    max: 20,
    keyPrefix: "upload",
});

const sensitiveLimiter = rateLimit({
    windowMs: 60_000,
    max: 60,
    keyPrefix: "sensitive",
});

app.use("/api/stripe", sensitiveLimiter);
app.use("/api/orders", sensitiveLimiter);
app.use("/api/products", sensitiveLimiter);

app.post("/api/upload", uploadLimiter, uploadMiddleware, uploadHandler);
app.post("/upload", uploadLimiter, uploadMiddleware, uploadHandler);

app.use(usersRouter);
app.use(productsRouter);
app.use(ordersRouter);
app.use(dashboardRouter);
app.use(adminRouter);
app.use(stripeRouter);

app.use("/api", (req, res) => {
    res.status(404).json({
        success: false,
        message: "API endpoint not found.",
    });
});

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    if (error?.type === "entity.too.large") {
        return res.status(413).json({
            success: false,
            message: "Request body is too large.",
        });
    }

    if (error instanceof SyntaxError && "body" in error) {
        return res.status(400).json({
            success: false,
            message: "Invalid JSON request body.",
        });
    }

    console.error("Unhandled server error:", error?.message || error);

    return res.status(500).json({
        success: false,
        message: "Internal server error.",
    });
});

async function startServer() {
    try {
        await connectMongo();

        app.listen(port, () => {
            console.log(`PizzaHub server is running on port ${port}`);
        });
    } catch (error) {
        console.error(
            "Failed to connect to MongoDB:",
            error?.message || error
        );
        process.exitCode = 1;
    }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, async () => {
        try {
            await mongoClient.close();
        } catch {
        } finally {
            process.exit(0);
        }
    });
}

if (!process.env.VERCEL) {
    startServer();
}

export default app;