import { ObjectId } from "mongodb";

export const PRODUCT_CATEGORIES = [
    "Vegetarian Pizza",
    "Chicken Pizza",
    "Beef Pizza",
    "Cheese Pizza",
    "Pepperoni Pizza",
    "Other Pizza",
];

export const ORDER_STATUSES = [
    "pending",
    "accepted",
    "cancelled",
    "completed",
];

export const PRODUCT_STATUSES = ["pending", "approved", "rejected"];

export function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parsePagination(query, defaultLimit = 12, maxLimit = 100) {
    const rawPage = Number.parseInt(String(query?.page ?? "1"), 10);
    const rawLimit = Number.parseInt(
        String(query?.limit ?? String(defaultLimit)),
        10
    );

    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(rawLimit, 1), maxLimit)
        : defaultLimit;

    return { page, limit, skip: (page - 1) * limit };
}

export function isValidHttpUrl(value) {
    if (typeof value !== "string") return false;
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

export function isValidEmail(value) {
    return (
        typeof value === "string" &&
        value.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    );
}

export function normalizeCategory(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    const found = PRODUCT_CATEGORIES.find(
        (category) => category.toLowerCase() === trimmed.toLowerCase()
    );
    return found || null;
}

export function serializeProduct(doc, { includePrivate = false } = {}) {
    if (!doc) return null;

    const base = {
        id: String(doc._id),
        name: doc.name,
        description: doc.description,
        price: Number(doc.price),
        category: doc.category,
        image: doc.image,
        vendorId: String(doc.vendorId ?? ""),
        vendorName: doc.vendorName || "",
        vendorImage: doc.vendorImage || null,
        location: typeof doc.location === "string" ? doc.location : "",
        averageRating:
            typeof doc.averageRating === "number"
                ? Number(doc.averageRating.toFixed(1))
                : 0,
        ratingCount: Number.isInteger(doc.ratingCount) ? doc.ratingCount : 0,
        status: doc.status,
        createdAt: doc.createdAt || null,
        updatedAt: doc.updatedAt || null,
    };

    if (includePrivate) {
        base.vendorEmail = doc.vendorEmail || "";
        base.rejectionReason = doc.rejectionReason || null;
        base.reviewedAt = doc.reviewedAt || null;
        base.approvedAt = doc.approvedAt || null;
    }

    return base;
}

export function serializeOrder(doc) {
    if (!doc) return null;
    return {
        id: String(doc._id),
        customerId: String(doc.customerId ?? ""),
        customerName: doc.customerName || "",
        customerEmail: doc.customerEmail || "",
        vendorId: String(doc.vendorId ?? ""),
        vendorName: doc.vendorName || "",
        vendorEmail: doc.vendorEmail || "",
        productId: String(doc.productId ?? ""),
        productName: doc.productName || "",
        productImage: doc.productImage || null,
        price: Number(doc.price ?? 0),
        quantity: Number(doc.quantity ?? 0),
        totalAmount: Number(doc.totalAmount ?? 0),
        status: doc.status || "pending",
        paymentMethod: doc.paymentMethod || "demo",
        paymentStatus: doc.paymentStatus || "demo_not_charged",
        createdAt: doc.createdAt || null,
        updatedAt: doc.updatedAt || null,
        acceptedAt: doc.acceptedAt || null,
        cancelledAt: doc.cancelledAt || null,
        completedAt: doc.completedAt || null,
    };
}

export function serializePayment(doc) {
    if (!doc) return null;
    return {
        id: String(doc._id),
        userId: String(doc.userId ?? ""),
        userName: doc.userName || "",
        userEmail: doc.userEmail || "",
        stripeSessionId: doc.stripeSessionId || "",
        stripePaymentIntentId: doc.stripePaymentIntentId || null,
        priceId: doc.priceId || "",
        quantity: Number(doc.quantity ?? 0),
        amount: Number(doc.amount ?? 0),
        currency: doc.currency || "",
        paymentStatus: doc.paymentStatus || "",
        sessionStatus: doc.sessionStatus || "",
        mode: doc.mode || "",
        createdAt: doc.createdAt || null,
        verified: doc.verified === true,
        verifiedAt: doc.verifiedAt || null,
        premiumActivated: doc.premiumActivated === true,
        premiumActivationNote: doc.premiumActivationNote || null,
    };
}

export function toValidObjectId(value) {
    if (value instanceof ObjectId) return value;
    if (typeof value === "string" && ObjectId.isValid(value)) {
        return new ObjectId(value);
    }
    return null;
}

export function roundMoney(value) {
    return Math.round(Number(value) * 100) / 100;
}

export function getClientUrl() {
    const fallback =
        process.env.NODE_ENV !== "production" ? "http://localhost:3000" : "";
    return (process.env.CLIENT_URL || fallback).trim().replace(/\/$/, "");
}

export function getAllowedOrigins() {
    const rawOrigins = [
        process.env.CLIENT_URL,
        ...(process.env.TRUSTED_ORIGINS || "").split(","),
    ];

    if (process.env.NODE_ENV !== "production") {
        rawOrigins.push("http://localhost:3000");
    }

    return [
        ...new Set(
            rawOrigins
                .map((origin) =>
                    typeof origin === "string"
                        ? origin.trim().replace(/\/$/, "")
                        : ""
                )
                .filter(Boolean)
        ),
    ];
}

export function getBetterAuthUrl() {
    const fallback =
        process.env.NODE_ENV !== "production"
            ? `http://localhost:${process.env.PORT || 8000}`
            : "";
    return (process.env.BETTER_AUTH_URL || fallback).trim().replace(/\/$/, "");
}
