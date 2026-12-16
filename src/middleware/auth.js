import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../auth.js";
import { db, toObjectId } from "../db.js";

const VALID_ROLES = ["customer", "vendor", "admin"];

export function normalizeUser(user) {
    if (!user) return null;

    const rawId = user.id ?? user._id;
    const role = VALID_ROLES.includes(user.role) ? user.role : "customer";

    return {
        id: String(rawId),
        name: typeof user.name === "string" ? user.name : "",
        email: typeof user.email === "string" ? user.email : "",
        image: typeof user.image === "string" && user.image ? user.image : null,
        role,
        premium: user.premium === true,
        emailVerified: user.emailVerified === true,
        createdAt: user.createdAt || null,
        updatedAt: user.updatedAt || null,
        premiumActivatedAt: user.premiumActivatedAt || null,
    };
}

export function sanitizeUser(user) {
    if (!user) return null;
    const normalized = normalizeUser(user);
    return normalized;
}

export async function getSessionUserFromRequest(req) {
    const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user) return null;

    let freshUser = null;
    try {
        freshUser = await db.collection("user").findOne({
            _id: toObjectId(session.user.id),
        });
    } catch {
        freshUser = null;
    }

    if (!freshUser) {
        freshUser = session.user;
    }

    return {
        session: session.session,
        user: normalizeUser({
            ...freshUser,
            id: String(freshUser._id ?? freshUser.id ?? session.user.id),
        }),
    };
}

export async function optionalAuth(req, res, next) {
    try {
        const result = await getSessionUserFromRequest(req);
        if (result) {
            req.user = result.user;
            req.session = result.session;
        }
    } catch {
        req.user = undefined;
        req.session = undefined;
    }
    next();
}

export async function requireAuth(req, res, next) {
    try {
        const result = await getSessionUserFromRequest(req);

        if (!result) {
            return res.status(401).json({
                success: false,
                message: "Authentication required. Please sign in.",
            });
        }

        req.user = result.user;
        req.session = result.session;
        next();
    } catch (error) {
        console.error("Session verification failed:", error?.message || error);
        return res.status(401).json({
            success: false,
            message: "Invalid or expired session. Please sign in again.",
        });
    }
}

export function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: "Authentication required. Please sign in.",
            });
        }

        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to perform this action.",
            });
        }

        next();
    };
}
