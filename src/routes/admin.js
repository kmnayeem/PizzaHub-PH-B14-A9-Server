import { Router } from "express";
import { requireAuth, requireRole, sanitizeUser } from "../middleware/auth.js";
import { db, dbNameValue, getCollections } from "../db.js";
import { getPremiumInfo } from "../services/stripe.js";
import {
    PRODUCT_CATEGORIES,
    PRODUCT_STATUSES,
    ORDER_STATUSES,
    escapeRegex,
    getClientUrl,
    parsePagination,
    serializeOrder,
    serializePayment,
    serializeProduct,
    toValidObjectId,
} from "../utils/helpers.js";

const router = Router();
const { users, products, orders, payments, sessions } = getCollections();

function buildSearchAnd(filters) {
    const and = [];

    for (const item of filters) {
        if (item) and.push(item);
    }

    return and.length ? { $and: and } : {};
}

async function attachVendorDetails(productDocs) {
    if (!productDocs.length) return [];

    const vendorIds = [
        ...new Set(productDocs.map((doc) => String(doc.vendorId || ""))),
    ].filter(Boolean);

    const objectIds = vendorIds
        .map((id) => toValidObjectId(id))
        .filter(Boolean);

    const vendorDocs = objectIds.length
        ? await users
              .find(
                  { _id: { $in: objectIds } },
                  { projection: { name: 1, email: 1, image: 1 } }
              )
              .toArray()
        : [];

    const vendorMap = new Map(
        vendorDocs.map((vendor) => [
            String(vendor._id),
            {
                id: String(vendor._id),
                name: vendor.name || "",
                email: vendor.email || "",
                image: vendor.image || null,
            },
        ])
    );

    return productDocs.map((doc) => {
        const serialized = serializeProduct(doc, { includePrivate: true });
        const vendor = vendorMap.get(String(doc.vendorId));

        return {
            ...serialized,
            vendor:
                vendor ||
                {
                    id: String(doc.vendorId || ""),
                    name: doc.vendorName || "",
                    email: doc.vendorEmail || "",
                    image: doc.vendorImage || null,
                },
            vendorName: vendor?.name || doc.vendorName || "",
            vendorEmail: vendor?.email || doc.vendorEmail || "",
            vendorImage: vendor?.image || doc.vendorImage || null,
        };
    });
}

export async function listPaymentsHandler(req, res) {
    try {
        const { search = "", status = "" } = req.query;
        const { page, limit, skip } = parsePagination(req.query, 12, 100);

        const and = [];

        if (typeof search === "string" && search.trim()) {
            const regex = {
                $regex: escapeRegex(search.trim().slice(0, 100)),
                $options: "i",
            };
            and.push({
                $or: [
                    { userName: regex },
                    { userEmail: regex },
                    { stripeSessionId: regex },
                    { stripePaymentIntentId: regex },
                ],
            });
        }

        if (typeof status === "string" && status.trim()) {
            if (["paid", "unpaid", "no_payment_required"].includes(status)) {
                and.push({ paymentStatus: status });
            } else if (status === "verified") {
                and.push({ verified: true });
            } else if (status === "unverified") {
                and.push({ verified: { $ne: true } });
            } else {
                return res.status(400).json({
                    success: false,
                    message: "Invalid payment status filter.",
                });
            }
        }

        const filter = buildSearchAnd(and);

        const [docs, total] = await Promise.all([
            payments
                .find(filter)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .toArray(),
            payments.countDocuments(filter),
        ]);

        return res.json({
            success: true,
            payments: docs.map(serializePayment),
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        });
    } catch (error) {
        console.error("List payments error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to load payment records.",
        });
    }
}

router.get(
    "/api/admin/users",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const { search = "", role = "", premium = "" } = req.query;
            const { page, limit, skip } = parsePagination(req.query, 12, 100);
            const and = [];

            if (typeof search === "string" && search.trim()) {
                const regex = {
                    $regex: escapeRegex(search.trim().slice(0, 100)),
                    $options: "i",
                };
                and.push({
                    $or: [{ name: regex }, { email: regex }],
                });
            }

            if (typeof role === "string" && role.trim()) {
                if (!["customer", "vendor", "admin"].includes(role)) {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid role filter.",
                    });
                }

                if (role === "customer") {
                    and.push({
                        $or: [
                            { role: "customer" },
                            { role: { $exists: false } },
                            { role: null },
                        ],
                    });
                } else {
                    and.push({ role });
                }
            }

            if (typeof premium === "string" && premium.trim()) {
                if (premium === "true") {
                    and.push({ premium: true });
                } else if (premium === "false") {
                    and.push({ premium: { $ne: true } });
                } else {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid premium filter.",
                    });
                }
            }

            const filter = buildSearchAnd(and);

            const [docs, total] = await Promise.all([
                users
                    .find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .toArray(),
                users.countDocuments(filter),
            ]);

            return res.json({
                success: true,
                users: docs.map((doc) =>
                    sanitizeUser({ ...doc, id: String(doc._id) })
                ),
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit),
            });
        } catch (error) {
            console.error("Admin users error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load users.",
            });
        }
    }
);

router.get(
    "/api/admin/users/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid user ID.",
                });
            }

            const userDoc = await users.findOne({ _id: objectId });

            if (!userDoc) {
                return res.status(404).json({
                    success: false,
                    message: "User not found.",
                });
            }

            const userId = String(userDoc._id);
            const [orderCount, productCount, paymentCount, vendorOrderCount] =
                await Promise.all([
                    orders.countDocuments({ customerId: userId }),
                    products.countDocuments({ vendorId: userId }),
                    payments.countDocuments({ userId }),
                    orders.countDocuments({ vendorId: userId }),
                ]);

            return res.json({
                success: true,
                user: {
                    ...sanitizeUser({ ...userDoc, id: userId }),
                    stats: {
                        ordersPlaced: orderCount,
                        productsCreated: productCount,
                        paymentsMade: paymentCount,
                        ordersReceived: vendorOrderCount,
                    },
                },
            });
        } catch (error) {
            console.error("Admin user detail error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load user details.",
            });
        }
    }
);

async function deactivateUserHandler(req, res) {
    try {
        const objectId = toValidObjectId(req.params.id);

        if (!objectId) {
            return res.status(400).json({
                success: false,
                message: "Invalid user ID.",
            });
        }

        const targetId = String(objectId);

        if (targetId === String(req.user.id)) {
            return res.status(400).json({
                success: false,
                message: "You cannot deactivate your own admin account.",
            });
        }

        const targetUser = await users.findOne({ _id: objectId });

        if (!targetUser) {
            return res.status(404).json({
                success: false,
                message: "User not found.",
            });
        }

        if (targetUser.role === "admin") {
            return res.status(403).json({
                success: false,
                message: "Admin accounts cannot be deactivated here.",
            });
        }

        const now = new Date();

        await users.updateOne(
            { _id: objectId },
            {
                $set: {
                    disabled: true,
                    disabledAt: now,
                    disabledBy: req.user.id,
                    updatedAt: now,
                },
            }
        );

        // Invalidate active Better Auth sessions while keeping historical orders/payments intact
        await sessions.deleteMany({
            $or: [{ userId: targetId }, { userId: objectId }],
        });

        let deactivatedProducts = 0;
        if (targetUser.role === "vendor") {
            const productResult = await products.updateMany(
                { vendorId: targetId, status: { $ne: "rejected" } },
                {
                    $set: {
                        status: "rejected",
                        rejectionReason: "Vendor account deactivated by admin",
                        updatedAt: now,
                    },
                }
            );
            deactivatedProducts = productResult.modifiedCount || 0;
        }

        const updatedUser = await users.findOne({ _id: objectId });

        return res.json({
            success: true,
            message: `${targetUser.role === "vendor" ? "Vendor" : "Customer"} account deactivated.`,
            deactivatedProducts,
            user: sanitizeUser({ ...updatedUser, id: targetId }),
        });
    } catch (error) {
        console.error("Admin deactivate user error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to deactivate user account.",
        });
    }
}

router.patch(
    "/api/admin/users/:id/deactivate",
    requireAuth,
    requireRole("admin"),
    deactivateUserHandler
);

router.delete(
    "/api/admin/users/:id",
    requireAuth,
    requireRole("admin"),
    deactivateUserHandler
);

async function getMarketplaceStatsForIds({ productIds, vendorOrderIds, customerIds }) {
    const [productStats, vendorOrderStats, customerOrderStats] =
        await Promise.all([
            productIds.length
                ? products
                      .aggregate([
                          { $match: { vendorId: { $in: productIds } } },
                          {
                              $group: {
                                  _id: "$vendorId",
                                  totalProducts: { $sum: 1 },
                                  approvedProducts: {
                                      $sum: {
                                          $cond: [
                                              { $eq: ["$status", "approved"] },
                                              1,
                                              0,
                                          ],
                                      },
                                  },
                                  pendingProducts: {
                                      $sum: {
                                          $cond: [
                                              { $eq: ["$status", "pending"] },
                                              1,
                                              0,
                                          ],
                                      },
                                  },
                                  rejectedProducts: {
                                      $sum: {
                                          $cond: [
                                              { $eq: ["$status", "rejected"] },
                                              1,
                                              0,
                                          ],
                                      },
                                  },
                              },
                          },
                      ])
                      .toArray()
                : [],
            vendorOrderIds.length
                ? orders
                      .aggregate([
                          { $match: { vendorId: { $in: vendorOrderIds } } },
                          {
                              $group: {
                                  _id: "$vendorId",
                                  totalOrders: { $sum: 1 },
                                  pendingOrders: {
                                      $sum: {
                                          $cond: [
                                              { $eq: ["$status", "pending"] },
                                              1,
                                              0,
                                          ],
                                      },
                                  },
                                  completedOrders: {
                                      $sum: {
                                          $cond: [
                                              { $eq: ["$status", "completed"] },
                                              1,
                                              0,
                                          ],
                                      },
                                  },
                                  revenue: {
                                      $sum: {
                                          $cond: [
                                              { $ne: ["$status", "cancelled"] },
                                              "$totalAmount",
                                              0,
                                          ],
                                      },
                                  },
                              },
                          },
                      ])
                      .toArray()
                : [],
            customerIds.length
                ? orders
                      .aggregate([
                          { $match: { customerId: { $in: customerIds } } },
                          {
                              $group: {
                                  _id: "$customerId",
                                  totalOrders: { $sum: 1 },
                                  completedOrders: {
                                      $sum: {
                                          $cond: [
                                              { $eq: ["$status", "completed"] },
                                              1,
                                              0,
                                          ],
                                      },
                                  },
                                  totalSpent: {
                                      $sum: {
                                          $cond: [
                                              { $ne: ["$status", "cancelled"] },
                                              "$totalAmount",
                                              0,
                                          ],
                                      },
                                  },
                              },
                          },
                      ])
                      .toArray()
                : [],
        ]);

    const toMap = (list) =>
        new Map(list.map((item) => [String(item._id), item]));

    return {
        productMap: toMap(productStats),
        vendorOrderMap: toMap(vendorOrderStats),
        customerOrderMap: toMap(customerOrderStats),
    };
}

router.get(
    "/api/admin/vendors",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const { search = "", premium = "" } = req.query;
            const { page, limit, skip } = parsePagination(req.query, 12, 100);
            const and = [{ role: "vendor" }];

            if (typeof search === "string" && search.trim()) {
                const regex = {
                    $regex: escapeRegex(search.trim().slice(0, 100)),
                    $options: "i",
                };
                and.push({ $or: [{ name: regex }, { email: regex }] });
            }

            if (premium === "true") and.push({ premium: true });
            if (premium === "false") and.push({ premium: { $ne: true } });

            const filter = buildSearchAnd(and);

            const [docs, total] = await Promise.all([
                users
                    .find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .toArray(),
                users.countDocuments(filter),
            ]);

            const ids = docs.map((doc) => String(doc._id));
            const { productMap, vendorOrderMap } =
                await getMarketplaceStatsForIds({
                    productIds: ids,
                    vendorOrderIds: ids,
                    customerIds: [],
                });

            const vendors = docs.map((doc) => {
                const id = String(doc._id);
                const productStats = productMap.get(id) || {};
                const orderStats = vendorOrderMap.get(id) || {};

                return {
                    ...sanitizeUser({ ...doc, id }),
                    stats: {
                        totalProducts: productStats.totalProducts || 0,
                        approvedProducts: productStats.approvedProducts || 0,
                        pendingProducts: productStats.pendingProducts || 0,
                        rejectedProducts: productStats.rejectedProducts || 0,
                        totalOrders: orderStats.totalOrders || 0,
                        pendingOrders: orderStats.pendingOrders || 0,
                        completedOrders: orderStats.completedOrders || 0,
                        revenue: Number(orderStats.revenue || 0),
                    },
                };
            });

            return res.json({
                success: true,
                vendors,
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit),
            });
        } catch (error) {
            console.error("Admin vendors error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load vendors.",
            });
        }
    }
);

router.get(
    "/api/admin/customers",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const { search = "" } = req.query;
            const { page, limit, skip } = parsePagination(req.query, 12, 100);
            const and = [
                {
                    $or: [
                        { role: "customer" },
                        { role: { $exists: false } },
                        { role: null },
                    ],
                },
            ];

            if (typeof search === "string" && search.trim()) {
                const regex = {
                    $regex: escapeRegex(search.trim().slice(0, 100)),
                    $options: "i",
                };
                and.push({ $or: [{ name: regex }, { email: regex }] });
            }

            const filter = buildSearchAnd(and);

            const [docs, total] = await Promise.all([
                users
                    .find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .toArray(),
                users.countDocuments(filter),
            ]);

            const ids = docs.map((doc) => String(doc._id));
            const { customerOrderMap } = await getMarketplaceStatsForIds({
                productIds: [],
                vendorOrderIds: [],
                customerIds: ids,
            });

            const customers = docs.map((doc) => {
                const id = String(doc._id);
                const orderStats = customerOrderMap.get(id) || {};

                return {
                    ...sanitizeUser({ ...doc, id }),
                    stats: {
                        totalOrders: orderStats.totalOrders || 0,
                        completedOrders: orderStats.completedOrders || 0,
                        totalSpent: Number(orderStats.totalSpent || 0),
                    },
                };
            });

            return res.json({
                success: true,
                customers,
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit),
            });
        } catch (error) {
            console.error("Admin customers error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load customers.",
            });
        }
    }
);

async function handleAdminProducts(req, res, forcedStatus = null) {
    try {
        const {
            search = "",
            category = "",
            vendorId = "",
            status: rawStatus = "",
        } = req.query;
        const status = forcedStatus || rawStatus;
        const { page, limit, skip } = parsePagination(req.query, 12, 100);
        const and = [];

        if (typeof status === "string" && status.trim()) {
            if (!PRODUCT_STATUSES.includes(status)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid product status filter.",
                });
            }
            and.push({ status });
        }

        if (typeof search === "string" && search.trim()) {
            const regex = {
                $regex: escapeRegex(search.trim().slice(0, 100)),
                $options: "i",
            };
            and.push({
                $or: [{ name: regex }, { vendorName: regex }],
            });
        }

        if (typeof category === "string" && category.trim()) {
            if (!PRODUCT_CATEGORIES.includes(category)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid category filter.",
                });
            }
            and.push({ category });
        }

        if (typeof vendorId === "string" && vendorId.trim()) {
            and.push({ vendorId: vendorId.trim() });
        }

        const filter = buildSearchAnd(and);

        const [docs, total] = await Promise.all([
            products
                .find(filter)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .toArray(),
            products.countDocuments(filter),
        ]);

        return res.json({
            success: true,
            products: await attachVendorDetails(docs),
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        });
    } catch (error) {
        console.error("Admin products error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to load products.",
        });
    }
}

router.get(
    "/api/admin/products",
    requireAuth,
    requireRole("admin"),
    (req, res) => handleAdminProducts(req, res)
);

router.get(
    "/api/admin/products/pending",
    requireAuth,
    requireRole("admin"),
    (req, res) => handleAdminProducts(req, res, "pending")
);

router.patch(
    "/api/admin/products/:id/approve",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid product ID.",
                });
            }

            const now = new Date();
            const result = await products.findOneAndUpdate(
                { _id: objectId },
                {
                    $set: {
                        status: "approved",
                        rejectionReason: null,
                        reviewedAt: now,
                        reviewedBy: req.user.id,
                        approvedAt: now,
                        updatedAt: now,
                    },
                },
                { returnDocument: "after" }
            );

            const updated = result && result.value ? result.value : result;

            if (!updated) {
                return res.status(404).json({
                    success: false,
                    message: "Product not found.",
                });
            }

            const [product] = await attachVendorDetails([updated]);

            return res.json({
                success: true,
                message: "Product approved.",
                product,
            });
        } catch (error) {
            console.error("Approve product error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to approve product.",
            });
        }
    }
);

router.patch(
    "/api/admin/products/:id/reject",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid product ID.",
                });
            }

            const reasonRaw = req.body?.reason;
            const reason =
                typeof reasonRaw === "string" && reasonRaw.trim()
                    ? reasonRaw.trim().slice(0, 500)
                    : "Rejected by admin.";

            const now = new Date();
            const result = await products.findOneAndUpdate(
                { _id: objectId },
                {
                    $set: {
                        status: "rejected",
                        rejectionReason: reason,
                        reviewedAt: now,
                        reviewedBy: req.user.id,
                        updatedAt: now,
                    },
                },
                { returnDocument: "after" }
            );

            const updated = result && result.value ? result.value : result;

            if (!updated) {
                return res.status(404).json({
                    success: false,
                    message: "Product not found.",
                });
            }

            const [product] = await attachVendorDetails([updated]);

            return res.json({
                success: true,
                message: "Product rejected.",
                product,
            });
        } catch (error) {
            console.error("Reject product error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to reject product.",
            });
        }
    }
);

const PENDING_ORDER_FILTER = {
    $or: [
        { status: { $regex: "^pending$", $options: "i" } },
        { status: { $exists: false } },
        { status: null },
        { status: "" },
    ],
};

router.get(
    "/api/admin/orders",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const {
                search = "",
                status = "",
                sort = "newest",
            } = req.query;
            const { page, limit, skip } = parsePagination(req.query, 12, 100);
            const and = [];

            if (typeof search === "string" && search.trim()) {
                const regex = {
                    $regex: escapeRegex(search.trim().slice(0, 100)),
                    $options: "i",
                };
                and.push({
                    $or: [
                        { customerName: regex },
                        { customerEmail: regex },
                        { productName: regex },
                        { vendorName: regex },
                        { vendorEmail: regex },
                    ],
                });
            }

            if (typeof status === "string" && status.trim()) {
                const normalizedStatus = status.trim().toLowerCase();
                if (!ORDER_STATUSES.includes(normalizedStatus)) {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid order status filter.",
                    });
                }
                if (normalizedStatus === "pending") {
                    and.push(PENDING_ORDER_FILTER);
                } else {
                    and.push({
                        status: { $regex: `^${normalizedStatus}$`, $options: "i" },
                    });
                }
            }

            const filter = buildSearchAnd(and);

            const sortMap = {
                newest: { createdAt: -1 },
                oldest: { createdAt: 1 },
                amount_desc: { totalAmount: -1, createdAt: -1 },
                amount_asc: { totalAmount: 1, createdAt: -1 },
            };
            const sortQuery = sortMap[sort] || sortMap.newest;

            const [docs, total, pendingCount] = await Promise.all([
                orders
                    .find(filter)
                    .sort(sortQuery)
                    .skip(skip)
                    .limit(limit)
                    .toArray(),
                orders.countDocuments(filter),
                orders.countDocuments(PENDING_ORDER_FILTER),
            ]);

            return res.json({
                success: true,
                orders: docs.map(serializeOrder),
                pendingCount,
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit),
            });
        } catch (error) {
            console.error("Admin orders error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load orders.",
            });
        }
    }
);

router.patch(
    "/api/admin/orders/:id/approve",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid order ID.",
                });
            }

            const now = new Date();
            const result = await orders.findOneAndUpdate(
                { _id: objectId, status: "pending" },
                {
                    $set: {
                        status: "accepted",
                        acceptedAt: now,
                        approvedByAdminId: req.user.id,
                        updatedAt: now,
                    },
                },
                { returnDocument: "after" }
            );

            const updated = result && result.value ? result.value : result;

            if (!updated) {
                const existing = await orders.findOne({ _id: objectId });
                if (!existing) {
                    return res.status(404).json({
                        success: false,
                        message: "Order not found.",
                    });
                }
                return res.status(409).json({
                    success: false,
                    message: "Only pending orders can be approved.",
                });
            }

            return res.json({
                success: true,
                message: "Order approved.",
                order: serializeOrder(updated),
            });
        } catch (error) {
            console.error("Admin approve order error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to approve order.",
            });
        }
    }
);

router.patch(
    "/api/admin/orders/:id/reject",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid order ID.",
                });
            }

            const now = new Date();
            const result = await orders.findOneAndUpdate(
                { _id: objectId, status: "pending" },
                {
                    $set: {
                        status: "cancelled",
                        cancelledAt: now,
                        cancelledBy: "admin",
                        updatedAt: now,
                    },
                },
                { returnDocument: "after" }
            );

            const updated = result && result.value ? result.value : result;

            if (!updated) {
                const existing = await orders.findOne({ _id: objectId });
                if (!existing) {
                    return res.status(404).json({
                        success: false,
                        message: "Order not found.",
                    });
                }
                return res.status(409).json({
                    success: false,
                    message: "Only pending orders can be rejected.",
                });
            }

            return res.json({
                success: true,
                message: "Order rejected.",
                order: serializeOrder(updated),
            });
        } catch (error) {
            console.error("Admin reject order error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to reject order.",
            });
        }
    }
);

router.get(
    "/api/admin/payments",
    requireAuth,
    requireRole("admin"),
    listPaymentsHandler
);

router.get(
    "/api/admin/settings",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        let premium = null;
        let premiumError = false;

        try {
            const info = await getPremiumInfo();
            premium = {
                productName: info.productName,
                amount: info.amount,
                currency: info.currency,
                currencyLabel: info.currencyLabel,
                unitAmount: info.unitAmount,
                mode: info.mode,
                isOneTime: info.isOneTime,
                active: info.active,
            };
        } catch (error) {
            premiumError = true;
            console.error(
                "Admin settings premium lookup error:",
                error?.message || error
            );
        }

        return res.json({
            success: true,
            settings: {
                databaseName: dbNameValue,
                clientUrl: getClientUrl(),
                premium,
                premiumError,
                customerOrders: {
                    paymentMode: "demo",
                    chargesOnline: false,
                },
                stripe: {
                    configured: Boolean(process.env.STRIPE_SECRET_KEY),
                    priceConfigured: Boolean(process.env.STRIPE_PRICE_ID),
                    webhooksEnabled: false,
                    verification: "server-side checkout session retrieval",
                },
                imgbb: {
                    configured: Boolean(process.env.IMGBB_API_KEY),
                },
                auth: {
                    provider: "better-auth",
                    googleEnabled: Boolean(
                        process.env.GOOGLE_CLIENT_ID &&
                            process.env.GOOGLE_CLIENT_SECRET
                    ),
                },
            },
        });
    }
);

export default router;
