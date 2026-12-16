import { fromNodeHeaders } from "better-auth/node";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { auth } from "../auth.js";
import { db, toObjectId } from "../db.js";
import { getBetterAuthUrl } from "../utils/helpers.js";

const VALID_ROLES = ["customer", "vendor", "admin"];

const AUTH_BASE_URL = getBetterAuthUrl();

let cachedJWKS = null;

function getJWKS() {
    if (!AUTH_BASE_URL) {
        throw new Error("BETTER_AUTH_URL is not configured on the server.");
    }
    if (!cachedJWKS) {
        cachedJWKS = createRemoteJWKSet(
            new URL(`${AUTH_BASE_URL}/api/auth/jwks`)
        );
    }
    return cachedJWKS;
}

async function findNormalizedUser(userId, fallbackUser = null) {
    let freshUser = null;
    try {
        freshUser = await db.collection("user").findOne({
            _id: toObjectId(userId),
        });
    } catch {
        freshUser = null;
    }

    const source = freshUser || fallbackUser;
    if (!source) return null;

    return normalizeUser({
        ...source,
        id: String(source._id ?? source.id ?? userId),
    });
}

export async function verifyBearerJwt(token) {
    const { payload } = await jwtVerify(token, getJWKS(), {
        issuer: AUTH_BASE_URL,
        audience: AUTH_BASE_URL,
    });

    if (!payload?.sub) {
        throw new Error("JWT missing subject claim");
    }

    const user = await findNormalizedUser(payload.sub, {
        id: payload.sub,
        name: payload.name,
        email: payload.email,
        image: payload.image,
        role: payload.role,
        premium: payload.premium,
        emailVerified: payload.emailVerified,
    });

    if (!user) {
        throw new Error("User not found for JWT subject");
    }

    if (user.disabled) {
        throw new Error("Account has been deactivated");
    }

    return { payload, user };
}

export async function verifyToken(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
            success: false,
            message: "Unauthorized!",
        });
    }

    const token = authHeader.slice(7).trim();

    if (!token) {
        return res.status(401).json({
            success: false,
            message: "Unauthorized!",
        });
    }

    try {
        const { payload, user } = await verifyBearerJwt(token);
        req.user = user;
        req.jwtPayload = payload;
        next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Invalid or expired token.",
        });
    }
}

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
        disabled: user.disabled === true,
        disabledAt: user.disabledAt || null,
        location: typeof user.location === "string" ? user.location.trim() : "",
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
    const authHeader = req.headers.authorization;

    if (authHeader && authHeader.startsWith("Bearer ")) {
        const token = authHeader.slice(7).trim();
        if (!token) return null;
        const { payload, user } = await verifyBearerJwt(token);
        return { session: null, jwtPayload: payload, user };
    }

    const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user) return null;

    const user = await findNormalizedUser(session.user.id, session.user);
    if (!user || user.disabled) return null;

    return {
        session: session.session,
        user,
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
