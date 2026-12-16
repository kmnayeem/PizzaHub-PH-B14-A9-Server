import { Router } from "express";
import {
    requireAuth,
    requireRole,
    optionalAuth,
} from "../middleware/auth.js";
import { getCollections, toObjectId } from "../db.js";
import {
    PRODUCT_CATEGORIES,
    escapeRegex,
    isValidHttpUrl,
    normalizeCategory,
    parsePagination,
    roundMoney,
    serializeProduct,
    toValidObjectId,
} from "../utils/helpers.js";

const router = Router();
const { products, users, ratings, orders } = getCollections();

async function attachVendors(productDocs, { includeEmail = false } = {}) {
    if (!productDocs.length) return [];

    const vendorIdStrings = [
        ...new Set(productDocs.map((doc) => String(doc.vendorId || ""))),
    ].filter(Boolean);

    const vendorObjectIds = vendorIdStrings
        .map((id) => toObjectId(id))
        .filter((id) => id && typeof id !== "string");

    const vendorDocs = vendorObjectIds.length
        ? await users.find({ _id: { $in: vendorObjectIds } }).toArray()
        : [];

    const vendorMap = new Map(
        vendorDocs.map((vendor) => [
            String(vendor._id),
            {
                id: String(vendor._id),
                name: vendor.name || "PizzaHub Vendor",
                image: vendor.image || null,
                location: typeof vendor.location === "string" ? vendor.location : "",
                ...(includeEmail ? { email: vendor.email || "" } : {}),
            },
        ])
    );

    return productDocs.map((doc) => {
        const serialized = serializeProduct(doc, {
            includePrivate: true,
        });
        const vendor = vendorMap.get(String(doc.vendorId));
        const resolvedLocation =
            (typeof doc.location === "string" && doc.location.trim()) ||
            vendor?.location ||
            "";

        return {
            ...serialized,
            location: resolvedLocation,
            vendor:
                vendor ||
                {
                    id: String(doc.vendorId || ""),
                    name: doc.vendorName || "PizzaHub Vendor",
                    image: doc.vendorImage || null,
                    location: resolvedLocation,
                    ...(includeEmail ? { email: doc.vendorEmail || "" } : {}),
                },
            vendorName: vendor?.name || doc.vendorName || "",
            vendorImage: vendor?.image || doc.vendorImage || null,
            ...(includeEmail
                ? { vendorEmail: vendor?.email || doc.vendorEmail || "" }
                : { vendorEmail: undefined }),
        };
    });
}

router.get("/api/products", async (req, res) => {
    try {
        const {
            search = "",
            category = "",
            minPrice,
            maxPrice,
            sort = "newest",
        } = req.query;
        const { page, limit, skip } = parsePagination(req.query, 9, 48);

        const filter = { status: "approved" };

        if (typeof search === "string" && search.trim()) {
            filter.name = {
                $regex: escapeRegex(search.trim().slice(0, 100)),
                $options: "i",
            };
        }

        if (typeof category === "string" && category.trim()) {
            const normalized = normalizeCategory(category);

            if (!normalized) {
                return res.json({
                    success: true,
                    products: [],
                    total: 0,
                    page,
                    limit,
                    totalPages: 0,
                    categories: PRODUCT_CATEGORIES,
                });
            }

            filter.category = normalized;
        }

        const hasMin =
            minPrice !== undefined && String(minPrice).trim() !== "";
        const hasMax =
            maxPrice !== undefined && String(maxPrice).trim() !== "";
        const min = hasMin ? Number(String(minPrice).trim()) : null;
        const max = hasMax ? Number(String(maxPrice).trim()) : null;

        if (hasMin && (!Number.isFinite(min) || min < 0)) {
            return res.status(400).json({
                success: false,
                message: "Minimum price must be 0 or greater.",
            });
        }

        if (hasMax && (!Number.isFinite(max) || max < 0)) {
            return res.status(400).json({
                success: false,
                message: "Maximum price must be 0 or greater.",
            });
        }

        if (hasMin && hasMax && min > max) {
            return res.status(400).json({
                success: false,
                message: "Minimum price cannot be greater than maximum price.",
            });
        }

        if (hasMin || hasMax) {
            filter.price = {};
            if (hasMin) filter.price.$gte = min;
            if (hasMax) filter.price.$lte = max;
        }

        const sortOptions = {
            newest: { createdAt: -1 },
            oldest: { createdAt: 1 },
            price_asc: { price: 1, createdAt: -1 },
            price_desc: { price: -1, createdAt: -1 },
            rating_desc: { averageRating: -1, ratingCount: -1, createdAt: -1 },
            name_asc: { name: 1 },
        };

        const sortQuery = sortOptions[sort] || sortOptions.newest;

        const [docs, total] = await Promise.all([
            products
                .find(filter)
                .sort(sortQuery)
                .skip(skip)
                .limit(limit)
                .toArray(),
            products.countDocuments(filter),
        ]);

        const serialized = await attachVendors(docs);

        return res.json({
            success: true,
            products: serialized,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
            categories: PRODUCT_CATEGORIES,
        });
    } catch (error) {
        console.error("List products error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to load products.",
        });
    }
});

router.get(
    "/api/products/mine",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            const docs = await products
                .find({ vendorId: req.user.id })
                .sort({ createdAt: -1 })
                .toArray();

            const serialized = docs.map((doc) => ({
                ...serializeProduct(doc, { includePrivate: true }),
                vendor: {
                    id: req.user.id,
                    name: req.user.name,
                    email: req.user.email,
                    image: req.user.image,
                },
            }));

            return res.json({ success: true, products: serialized });
        } catch (error) {
            console.error("Vendor products error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load your products.",
            });
        }
    }
);

router.get("/api/products/:id", optionalAuth, async (req, res) => {
    try {
        const objectId = toValidObjectId(req.params.id);

        if (!objectId) {
            return res.status(400).json({
                success: false,
                message: "Invalid product ID.",
            });
        }

        const doc = await products.findOne({ _id: objectId });

        if (!doc) {
            return res.status(404).json({
                success: false,
                message: "Product not found.",
            });
        }

        const isOwner =
            req.user && String(doc.vendorId) === String(req.user.id);
        const isAdmin = req.user && req.user.role === "admin";

        if (doc.status !== "approved" && !isOwner && !isAdmin) {
            return res.status(404).json({
                success: false,
                message: "Product not found.",
            });
        }

        const [product] = await attachVendors([doc], {
            includeEmail: false,
        });

        let myRating = null;
        let canRate = false;
        if (req.user?.role === "customer") {
            const [existingRating, qualifyingOrder] = await Promise.all([
                ratings.findOne({
                    productId: String(doc._id),
                    customerId: req.user.id,
                }),
                orders.findOne({
                    customerId: req.user.id,
                    productId: String(doc._id),
                    status: "completed",
                }),
            ]);
            myRating = existingRating?.rating ?? null;
            canRate = Boolean(qualifyingOrder);
        }

        return res.json({
            success: true,
            myRating,
            canRate,
            product: {
                ...product,
                ...(isOwner || isAdmin
                    ? {
                          rejectionReason: doc.rejectionReason || null,
                          status: doc.status,
                      }
                    : {}),
            },
        });
    } catch (error) {
        console.error("Product detail error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to load product.",
        });
    }
});

router.post(
    "/api/products/:id/rating",
    requireAuth,
    requireRole("customer"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid product ID.",
                });
            }

            const ratingValue = Number(req.body?.rating);

            if (
                !Number.isInteger(ratingValue) ||
                ratingValue < 1 ||
                ratingValue > 5
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Rating must be a whole number from 1 to 5.",
                });
            }

            const product = await products.findOne({ _id: objectId });

            if (!product || product.status !== "approved") {
                return res.status(404).json({
                    success: false,
                    message: "This pizza is not available for rating.",
                });
            }

            const productIdStr = String(product._id);

            const qualifyingOrder = await orders.findOne({
                customerId: req.user.id,
                productId: productIdStr,
                status: "completed",
            });

            if (!qualifyingOrder) {
                return res.status(403).json({
                    success: false,
                    code: "PURCHASE_REQUIRED",
                    message:
                        "You can rate this pizza only after your order for it is completed.",
                });
            }

            const now = new Date();

            await ratings.updateOne(
                { productId: productIdStr, customerId: req.user.id },
                {
                    $set: {
                        rating: ratingValue,
                        updatedAt: now,
                    },
                    $setOnInsert: {
                        productId: productIdStr,
                        customerId: req.user.id,
                        createdAt: now,
                    },
                },
                { upsert: true }
            );

            const [stats] = await ratings
                .aggregate([
                    { $match: { productId: productIdStr } },
                    {
                        $group: {
                            _id: "$productId",
                            avg: { $avg: "$rating" },
                            count: { $sum: 1 },
                        },
                    },
                ])
                .toArray();

            const averageRating = stats
                ? Number(Number(stats.avg).toFixed(1))
                : ratingValue;
            const ratingCount = stats ? stats.count : 1;

            await products.updateOne(
                { _id: objectId },
                {
                    $set: {
                        averageRating,
                        ratingCount,
                        updatedAt: now,
                    },
                }
            );

            return res.json({
                success: true,
                message: "Rating saved.",
                averageRating,
                ratingCount,
                myRating: ratingValue,
            });
        } catch (error) {
            console.error("Rate product error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to save your rating.",
            });
        }
    }
);

router.post(
    "/api/products",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            if (req.user.premium !== true) {
                return res.status(403).json({
                    success: false,
                    code: "PREMIUM_REQUIRED",
                    message:
                        "Premium membership is required before you can add products.",
                });
            }

            const body = req.body || {};
            const name =
                typeof body.name === "string" ? body.name.trim() : "";
            const description =
                typeof body.description === "string"
                    ? body.description.trim()
                    : "";
            const price = Number(body.price);
            const category = normalizeCategory(body.category);
            const image =
                typeof body.image === "string" ? body.image.trim() : "";
            const location =
                typeof body.location === "string"
                    ? body.location.trim()
                    : req.user.location || "";

            if (location.length < 2 || location.length > 120) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Selling location must be between 2 and 120 characters.",
                });
            }

            if (name.length < 2 || name.length > 120) {
                return res.status(400).json({
                    success: false,
                    message: "Product name must be between 2 and 120 characters.",
                });
            }

            if (description.length < 5 || description.length > 2000) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Description must be between 5 and 2000 characters.",
                });
            }

            if (!Number.isFinite(price) || price <= 0 || price > 1000000) {
                return res.status(400).json({
                    success: false,
                    message: "Price must be a positive number.",
                });
            }

            if (!category) {
                return res.status(400).json({
                    success: false,
                    message: "Please choose a valid pizza category.",
                });
            }

            if (!isValidHttpUrl(image) || image.length > 2048) {
                return res.status(400).json({
                    success: false,
                    message: "Please provide a valid product image URL.",
                });
            }

            const now = new Date();
            const doc = {
                name,
                description,
                price: roundMoney(price),
                category,
                image,
                vendorId: req.user.id,
                vendorName: req.user.name,
                vendorEmail: req.user.email,
                vendorImage: req.user.image,
                location,
                averageRating: 0,
                ratingCount: 0,
                status: "pending",
                rejectionReason: null,
                reviewedAt: null,
                reviewedBy: null,
                approvedAt: null,
                createdAt: now,
                updatedAt: now,
            };

            const result = await products.insertOne(doc);

            return res.status(201).json({
                success: true,
                product: serializeProduct(
                    { ...doc, _id: result.insertedId },
                    { includePrivate: true }
                ),
            });
        } catch (error) {
            console.error("Create product error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to create product.",
            });
        }
    }
);

router.patch(
    "/api/products/:id",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid product ID.",
                });
            }

            const existing = await products.findOne({ _id: objectId });

            if (!existing) {
                return res.status(404).json({
                    success: false,
                    message: "Product not found.",
                });
            }

            if (String(existing.vendorId) !== String(req.user.id)) {
                return res.status(403).json({
                    success: false,
                    message: "You can only edit your own products.",
                });
            }

            const body = req.body || {};
            const updates = {};

            if (body.name !== undefined) {
                const name =
                    typeof body.name === "string" ? body.name.trim() : "";
                if (name.length < 2 || name.length > 120) {
                    return res.status(400).json({
                        success: false,
                        message:
                            "Product name must be between 2 and 120 characters.",
                    });
                }
                updates.name = name;
            }

            if (body.description !== undefined) {
                const description =
                    typeof body.description === "string"
                        ? body.description.trim()
                        : "";
                if (description.length < 5 || description.length > 2000) {
                    return res.status(400).json({
                        success: false,
                        message:
                            "Description must be between 5 and 2000 characters.",
                    });
                }
                updates.description = description;
            }

            if (body.price !== undefined) {
                const price = Number(body.price);
                if (
                    !Number.isFinite(price) ||
                    price <= 0 ||
                    price > 1000000
                ) {
                    return res.status(400).json({
                        success: false,
                        message: "Price must be a positive number.",
                    });
                }
                updates.price = roundMoney(price);
            }

            if (body.category !== undefined) {
                const category = normalizeCategory(body.category);
                if (!category) {
                    return res.status(400).json({
                        success: false,
                        message: "Please choose a valid pizza category.",
                    });
                }
                updates.category = category;
            }

            if (body.image !== undefined) {
                const image =
                    typeof body.image === "string" ? body.image.trim() : "";
                if (!isValidHttpUrl(image) || image.length > 2048) {
                    return res.status(400).json({
                        success: false,
                        message: "Please provide a valid product image URL.",
                    });
                }
                updates.image = image;
            }

            if (body.location !== undefined) {
                if (typeof body.location !== "string") {
                    return res.status(400).json({
                        success: false,
                        message: "Location must be text.",
                    });
                }
                const location = body.location.trim();
                if (location.length < 2 || location.length > 120) {
                    return res.status(400).json({
                        success: false,
                        message:
                            "Selling location must be between 2 and 120 characters.",
                    });
                }
                updates.location = location;
            }

            if (Object.keys(updates).length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "No supported product fields were provided.",
                });
            }

            const hasMaterialChange = Object.entries(updates).some(
                ([key, value]) => existing[key] !== value
            );

            if (!hasMaterialChange) {
                return res.json({
                    success: true,
                    product: serializeProduct(existing, {
                        includePrivate: true,
                    }),
                });
            }

            updates.status = "pending";
            updates.rejectionReason = null;
            updates.updatedAt = new Date();

            await products.updateOne(
                { _id: objectId },
                { $set: updates }
            );

            const updated = await products.findOne({ _id: objectId });

            return res.json({
                success: true,
                message:
                    "Product updated and submitted for admin approval.",
                product: serializeProduct(updated, { includePrivate: true }),
            });
        } catch (error) {
            console.error("Update product error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to update product.",
            });
        }
    }
);

router.delete(
    "/api/products/:id",
    requireAuth,
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid product ID.",
                });
            }

            const existing = await products.findOne({ _id: objectId });

            if (!existing) {
                return res.status(404).json({
                    success: false,
                    message: "Product not found.",
                });
            }

            const isOwner =
                req.user.role === "vendor" &&
                String(existing.vendorId) === String(req.user.id);
            const isAdmin = req.user.role === "admin";

            if (!isOwner && !isAdmin) {
                return res.status(403).json({
                    success: false,
                    message: "You can only delete your own products.",
                });
            }

            await products.deleteOne({ _id: objectId });

            return res.json({
                success: true,
                message: "Product deleted.",
            });
        } catch (error) {
            console.error("Delete product error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to delete product.",
            });
        }
    }
);

export default router;
