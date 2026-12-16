import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { getCollections } from "../db.js";
import { serializeOrder } from "../utils/helpers.js";

const router = Router();
const { orders, products, users, payments } = getCollections();

function countByStatus(docs, statuses) {
    const counts = Object.fromEntries(statuses.map((status) => [status, 0]));

    for (const doc of docs) {
        const normalized =
            typeof doc.status === "string" && doc.status.trim()
                ? doc.status.trim().toLowerCase()
                : "pending";
        if (counts[normalized] !== undefined) {
            counts[normalized] += 1;
        }
    }

    return counts;
}

router.get("/api/dashboard/customer", requireAuth, async (req, res) => {
    try {
        const customerOrders = await orders
            .find({ customerId: req.user.id })
            .sort({ createdAt: -1 })
            .toArray();

        const counts = countByStatus(customerOrders, [
            "pending",
            "accepted",
            "cancelled",
            "completed",
        ]);

        return res.json({
            success: true,
            stats: {
                totalOrders: customerOrders.length,
                pendingOrders: counts.pending,
                acceptedOrders: counts.accepted,
                cancelledOrders: counts.cancelled,
                completedOrders: counts.completed,
            },
            recentOrders: customerOrders.slice(0, 5).map(serializeOrder),
        });
    } catch (error) {
        console.error("Customer dashboard error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to load dashboard data.",
        });
    }
});

router.get(
    "/api/dashboard/vendor",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            const [vendorProducts, vendorOrders] = await Promise.all([
                products.find({ vendorId: req.user.id }).toArray(),
                orders
                    .find({ vendorId: req.user.id })
                    .sort({ createdAt: -1 })
                    .toArray(),
            ]);

            const productCounts = countByStatus(vendorProducts, [
                "pending",
                "approved",
                "rejected",
            ]);
            const orderCounts = countByStatus(vendorOrders, [
                "pending",
                "accepted",
                "cancelled",
                "completed",
            ]);

            return res.json({
                success: true,
                stats: {
                    totalProducts: vendorProducts.length,
                    approvedProducts: productCounts.approved,
                    pendingProducts: productCounts.pending,
                    rejectedProducts: productCounts.rejected,
                    totalOrders: vendorOrders.length,
                    pendingOrders: orderCounts.pending,
                    acceptedOrders: orderCounts.accepted,
                    cancelledOrders: orderCounts.cancelled,
                    completedOrders: orderCounts.completed,
                },
                premium: req.user.premium,
                recentOrders: vendorOrders.slice(0, 5).map(serializeOrder),
            });
        } catch (error) {
            console.error("Vendor dashboard error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load dashboard data.",
            });
        }
    }
);

router.get(
    "/api/dashboard/admin",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const [
                totalUsers,
                totalVendors,
                totalCustomers,
                totalPremiumVendors,
                totalProducts,
                pendingProducts,
                approvedProducts,
                rejectedProducts,
                allOrders,
                allPayments,
            ] = await Promise.all([
                users.countDocuments({}),
                users.countDocuments({ role: "vendor" }),
                users.countDocuments({ role: "customer" }),
                users.countDocuments({ role: "vendor", premium: true }),
                products.countDocuments({}),
                products.countDocuments({ status: "pending" }),
                products.countDocuments({ status: "approved" }),
                products.countDocuments({ status: "rejected" }),
                orders.find({}).sort({ createdAt: -1 }).toArray(),
                payments.find({}).toArray(),
            ]);

            const orderCounts = countByStatus(allOrders, [
                "pending",
                "accepted",
                "cancelled",
                "completed",
            ]);

            const seenSessions = new Set();
            const verifiedPayments = allPayments.filter((payment) => {
                if (
                    payment.verified !== true ||
                    payment.paymentStatus !== "paid"
                ) {
                    return false;
                }
                if (
                    payment.stripeSessionId &&
                    seenSessions.has(payment.stripeSessionId)
                ) {
                    return false;
                }
                if (payment.stripeSessionId) {
                    seenSessions.add(payment.stripeSessionId);
                }
                return true;
            });

            const BDT_PER_USD = 120;
            const totalRevenueMinor = verifiedPayments.reduce(
                (sum, payment) => {
                    const rawAmount = Number(payment.amount || 0);
                    const currency = String(
                        payment.currency || "usd"
                    ).toLowerCase();
                    if (currency === "bdt") {
                        return sum + Math.round(rawAmount / BDT_PER_USD);
                    }
                    return sum + rawAmount;
                },
                0
            );

            return res.json({
                success: true,
                stats: {
                    totalUsers,
                    totalVendors,
                    totalCustomers,
                    totalPremiumVendors,
                    totalProducts,
                    pendingProducts,
                    approvedProducts,
                    rejectedProducts,
                    totalOrders: allOrders.length,
                    pendingOrders: orderCounts.pending,
                    acceptedOrders: orderCounts.accepted,
                    cancelledOrders: orderCounts.cancelled,
                    completedOrders: orderCounts.completed,
                    totalPayments: allPayments.length,
                    verifiedPayments: verifiedPayments.length,
                    totalRevenueMinor,
                },
                recentOrders: allOrders.slice(0, 5).map(serializeOrder),
            });
        } catch (error) {
            console.error("Admin dashboard error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load dashboard data.",
            });
        }
    }
);

export default router;
