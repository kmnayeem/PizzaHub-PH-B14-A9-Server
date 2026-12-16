import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { getCollections } from "../db.js";
import {
    ORDER_STATUSES,
    roundMoney,
    serializeOrder,
    toValidObjectId,
} from "../utils/helpers.js";

const router = Router();
const { orders, products, users } = getCollections();

async function loadOrderWithAccess(req, res) {
    const objectId = toValidObjectId(req.params.id);

    if (!objectId) {
        res.status(400).json({
            success: false,
            message: "Invalid order ID.",
        });
        return null;
    }

    const order = await orders.findOne({ _id: objectId });

    if (!order) {
        res.status(404).json({
            success: false,
            message: "Order not found.",
        });
        return null;
    }

    return { objectId, order };
}

router.post("/api/orders", requireAuth, async (req, res) => {
    try {
        if (req.user.role === "vendor" || req.user.role === "admin") {
            return res.status(403).json({
                success: false,
                code: "ORDER_ROLE_FORBIDDEN",
                message:
                    req.user.role === "admin"
                        ? "Admin accounts cannot place pizza orders."
                        : "Vendor accounts cannot place customer pizza orders.",
            });
        }

        const body = req.body || {};
        const productObjectId = toValidObjectId(body.productId);
        const quantity = Number(body.quantity);

        if (!productObjectId) {
            return res.status(400).json({
                success: false,
                message: "Please choose a valid product.",
            });
        }

        if (
            !Number.isInteger(quantity) ||
            quantity < 1 ||
            quantity > 99
        ) {
            return res.status(400).json({
                success: false,
                message: "Quantity must be a whole number between 1 and 99.",
            });
        }

        const product = await products.findOne({ _id: productObjectId });

        if (!product || product.status !== "approved") {
            return res.status(404).json({
                success: false,
                message: "This product is not available for ordering.",
            });
        }

        if (String(product.vendorId) === String(req.user.id)) {
            return res.status(400).json({
                success: false,
                message: "You cannot order your own product.",
            });
        }

        let vendorName = product.vendorName || "";
        let vendorEmail = product.vendorEmail || "";

        if (!vendorName || !vendorEmail) {
            const vendorObjectId = toValidObjectId(product.vendorId);
            const vendor = vendorObjectId
                ? await users.findOne({ _id: vendorObjectId })
                : null;

            vendorName = vendorName || vendor?.name || "PizzaHub Vendor";
            vendorEmail = vendorEmail || vendor?.email || "";
        }

        const unitPrice = roundMoney(Number(product.price));
        const quantityNumber = quantity;
        const totalAmount = roundMoney(unitPrice * quantityNumber);
        const now = new Date();

        const doc = {
            customerId: req.user.id,
            customerName: req.user.name,
            customerEmail: req.user.email,
            productId: String(product._id),
            productName: product.name,
            productImage: product.image,
            vendorId: String(product.vendorId),
            vendorName,
            vendorEmail,
            price: unitPrice,
            quantity: quantityNumber,
            totalAmount,
            status: "pending",
            paymentMethod: "demo",
            paymentStatus: "demo_not_charged",
            createdAt: now,
            updatedAt: now,
            acceptedAt: null,
            cancelledAt: null,
            cancelledBy: null,
            completedAt: null,
        };

        const result = await orders.insertOne(doc);

        return res.status(201).json({
            success: true,
            message: "Order placed with demo payment (no online charge).",
            order: serializeOrder({ ...doc, _id: result.insertedId }),
        });
    } catch (error) {
        console.error("Create order error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to place order.",
        });
    }
});

function parseOrderAmountRange(query, res) {
    const rawMin = query?.minAmount;
    const rawMax = query?.maxAmount;
    const hasMin = rawMin !== undefined && String(rawMin).trim() !== "";
    const hasMax = rawMax !== undefined && String(rawMax).trim() !== "";
    const parsedMin = hasMin ? Number(String(rawMin).trim()) : null;
    const parsedMax = hasMax ? Number(String(rawMax).trim()) : null;

    if (hasMin && (!Number.isFinite(parsedMin) || parsedMin < 0)) {
        res.status(400).json({
            success: false,
            message: "Minimum order amount must be 0 or greater.",
        });
        return { error: true };
    }

    if (hasMax && (!Number.isFinite(parsedMax) || parsedMax < 0)) {
        res.status(400).json({
            success: false,
            message: "Maximum order amount must be 0 or greater.",
        });
        return { error: true };
    }

    if (hasMin && hasMax && parsedMin > parsedMax) {
        res.status(400).json({
            success: false,
            message:
                "Minimum order amount cannot be greater than maximum order amount.",
        });
        return { error: true };
    }

    if (!hasMin && !hasMax) {
        return { error: false, filter: null };
    }

    const filter = {};
    if (hasMin) filter.$gte = parsedMin;
    if (hasMax) filter.$lte = parsedMax;
    return { error: false, filter };
}

router.get("/api/orders/my", requireAuth, async (req, res) => {
    try {
        const range = parseOrderAmountRange(req.query, res);
        if (range.error) return;

        const filter = { customerId: req.user.id };
        if (range.filter) {
            filter.totalAmount = range.filter;
        }

        const docs = await orders
            .find(filter)
            .sort({ createdAt: -1 })
            .toArray();

        return res.json({
            success: true,
            orders: docs.map(serializeOrder),
        });
    } catch (error) {
        console.error("Customer orders error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to load your orders.",
        });
    }
});

router.patch("/api/orders/:id/cancel", requireAuth, async (req, res) => {
    try {
        const loaded = await loadOrderWithAccess(req, res);
        if (!loaded) return;

        const { objectId, order } = loaded;

        if (String(order.customerId) !== String(req.user.id)) {
            return res.status(403).json({
                success: false,
                message: "You can only cancel your own orders.",
            });
        }

        if (order.status !== "pending") {
            return res.status(409).json({
                success: false,
                message: "This order can no longer be cancelled.",
            });
        }

        const now = new Date();
        const result = await orders.findOneAndUpdate(
            {
                _id: objectId,
                customerId: req.user.id,
                status: "pending",
            },
            {
                $set: {
                    status: "cancelled",
                    cancelledBy: "customer",
                    cancelledAt: now,
                    updatedAt: now,
                },
            },
            { returnDocument: "after" }
        );

        const updated = result && result.value ? result.value : result;

        if (!updated) {
            return res.status(409).json({
                success: false,
                message: "This order can no longer be cancelled.",
            });
        }

        return res.json({
            success: true,
            message: "Order cancelled.",
            order: serializeOrder(updated),
        });
    } catch (error) {
        console.error("Cancel order error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to cancel order.",
        });
    }
});

router.get(
    "/api/vendor/orders",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            const range = parseOrderAmountRange(req.query, res);
            if (range.error) return;

            const filter = { vendorId: req.user.id };
            const status = req.query.status;

            if (typeof status === "string" && status.trim()) {
                if (!ORDER_STATUSES.includes(status)) {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid order status filter.",
                    });
                }
                filter.status = status;
            }

            if (range.filter) {
                filter.totalAmount = range.filter;
            }

            const docs = await orders
                .find(filter)
                .sort({ createdAt: -1 })
                .toArray();

            const usedFreeOrders = await orders.countDocuments({
                vendorId: req.user.id,
                status: { $in: ["accepted", "completed"] },
            });

            return res.json({
                success: true,
                orders: docs.map(serializeOrder),
                freeOrderLimit: {
                    limit: 3,
                    used: usedFreeOrders,
                    remaining: Math.max(0, 3 - usedFreeOrders),
                    unlimited: req.user.premium === true,
                },
            });
        } catch (error) {
            console.error("Vendor orders error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load incoming orders.",
            });
        }
    }
);

router.patch(
    "/api/vendor/orders/:id/accept",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            const loaded = await loadOrderWithAccess(req, res);
            if (!loaded) return;

            const { objectId, order } = loaded;

            if (String(order.vendorId) !== String(req.user.id)) {
                return res.status(403).json({
                    success: false,
                    message: "You can only manage orders for your own products.",
                });
            }

            if (order.status !== "pending") {
                return res.status(409).json({
                    success: false,
                    message: "Only pending orders can be accepted.",
                });
            }

            if (req.user.premium !== true) {
                const usedCount = await orders.countDocuments({
                    vendorId: req.user.id,
                    status: { $in: ["accepted", "completed"] },
                });

                if (usedCount >= 3) {
                    return res.status(403).json({
                        success: false,
                        code: "FREE_ORDER_LIMIT_REACHED",
                        message:
                            "You have reached your free order limit (3 orders). Purchase Premium to manage unlimited orders.",
                    });
                }
            }

            const now = new Date();
            const result = await orders.findOneAndUpdate(
                {
                    _id: objectId,
                    vendorId: req.user.id,
                    status: "pending",
                },
                {
                    $set: {
                        status: "accepted",
                        acceptedAt: now,
                        updatedAt: now,
                    },
                },
                { returnDocument: "after" }
            );

            const updated = result && result.value ? result.value : result;

            if (!updated) {
                return res.status(409).json({
                    success: false,
                    message: "Only pending orders can be accepted.",
                });
            }

            return res.json({
                success: true,
                message: "Order accepted.",
                order: serializeOrder(updated),
            });
        } catch (error) {
            console.error("Accept order error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to accept order.",
            });
        }
    }
);

router.patch(
    "/api/vendor/orders/:id/cancel",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            const loaded = await loadOrderWithAccess(req, res);
            if (!loaded) return;

            const { objectId, order } = loaded;

            if (String(order.vendorId) !== String(req.user.id)) {
                return res.status(403).json({
                    success: false,
                    message: "You can only manage orders for your own products.",
                });
            }

            if (!["pending", "accepted"].includes(order.status)) {
                return res.status(409).json({
                    success: false,
                    message: "Only pending or accepted orders can be cancelled.",
                });
            }

            const now = new Date();
            const result = await orders.findOneAndUpdate(
                {
                    _id: objectId,
                    vendorId: req.user.id,
                    status: { $in: ["pending", "accepted"] },
                },
                {
                    $set: {
                        status: "cancelled",
                        cancelledBy: "vendor",
                        cancelledAt: now,
                        updatedAt: now,
                    },
                },
                { returnDocument: "after" }
            );

            const updated = result && result.value ? result.value : result;

            if (!updated) {
                return res.status(409).json({
                    success: false,
                    message: "Only pending or accepted orders can be cancelled.",
                });
            }

            return res.json({
                success: true,
                message: "Order cancelled.",
                order: serializeOrder(updated),
            });
        } catch (error) {
            console.error("Vendor cancel order error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to cancel order.",
            });
        }
    }
);

router.patch(
    "/api/vendor/orders/:id/complete",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            const loaded = await loadOrderWithAccess(req, res);
            if (!loaded) return;

            const { objectId, order } = loaded;

            if (String(order.vendorId) !== String(req.user.id)) {
                return res.status(403).json({
                    success: false,
                    message: "You can only manage orders for your own products.",
                });
            }

            if (order.status !== "accepted") {
                return res.status(409).json({
                    success: false,
                    message: "Only accepted orders can be marked as completed.",
                });
            }

            const now = new Date();
            const result = await orders.findOneAndUpdate(
                {
                    _id: objectId,
                    vendorId: req.user.id,
                    status: "accepted",
                },
                {
                    $set: {
                        status: "completed",
                        completedAt: now,
                        updatedAt: now,
                    },
                },
                { returnDocument: "after" }
            );

            const updated = result && result.value ? result.value : result;

            if (!updated) {
                return res.status(409).json({
                    success: false,
                    message: "Only accepted orders can be marked as completed.",
                });
            }

            return res.json({
                success: true,
                message: "Order marked as completed.",
                order: serializeOrder(updated),
            });
        } catch (error) {
            console.error("Complete order error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to complete order.",
            });
        }
    }
);

export default router;
