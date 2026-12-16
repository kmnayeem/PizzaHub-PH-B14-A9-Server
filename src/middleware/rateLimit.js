const buckets = new Map();

setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets.entries()) {
        if (now > entry.resetAt) buckets.delete(key);
    }
}, 60_000).unref?.();

export function rateLimit({ windowMs = 60_000, max = 60, keyPrefix = "rl" } = {}) {
    return (req, res, next) => {
        const ip =
            req.ip ||
            req.socket?.remoteAddress ||
            "unknown";
        const key = `${keyPrefix}:${ip}`;
        const now = Date.now();
        let entry = buckets.get(key);

        if (!entry || now > entry.resetAt) {
            entry = { count: 0, resetAt: now + windowMs };
            buckets.set(key, entry);
        }

        entry.count += 1;

        if (entry.count > max) {
            const retryAfter = Math.max(
                1,
                Math.ceil((entry.resetAt - now) / 1000)
            );
            res.setHeader("Retry-After", String(retryAfter));
            return res.status(429).json({
                success: false,
                message: "Too many requests. Please try again later.",
            });
        }

        next();
    };
}
