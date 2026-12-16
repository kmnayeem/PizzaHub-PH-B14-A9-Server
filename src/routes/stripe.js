import { Router } from "express";
import { requireAuth, requireRole, sanitizeUser } from "../middleware/auth.js";
import { getCollections } from "../db.js";
import {
    getPremiumInfo,
    getPremiumPrice,
    getStripe,
    getStripePriceId,
    PREMIUM_CURRENCY,
    PREMIUM_UNIT_AMOUNT,
} from "../services/stripe.js";
import {
    serializePayment,
    toValidObjectId,
} from "../utils/helpers.js";
import { listPaymentsHandler } from "./admin.js";

const router = Router();
const { users, payments, sessions } = getCollections();

function getClientUrl() {
    return (process.env.CLIENT_URL || "http://localhost:3000").replace(
        /\/$/,
        ""
    );
}

router.get("/api/premium/info", async (req, res) => {
    try {
        const info = await getPremiumInfo();
        return res.json({ success: true, premium: info });
    } catch (error) {
        console.error("Premium info error:", error?.message || error);
        return res.status(502).json({
            success: false,
            message: "Unable to load premium pricing right now.",
        });
    }
});

router.post(
    "/api/stripe/create-checkout-session",
    requireAuth,
    requireRole("vendor"),
    async (req, res) => {
        try {
            if (req.user.premium === true) {
                return res.status(409).json({
                    success: false,
                    code: "ALREADY_PREMIUM",
                    message:
                        "Premium is already active on this account. You cannot purchase it again.",
                });
            }

            const stripe = getStripe();
            const clientUrl = getClientUrl();
            let lineItem = {
                price_data: {
                    currency: PREMIUM_CURRENCY,
                    unit_amount: PREMIUM_UNIT_AMOUNT,
                    product_data: {
                        name: "PizzaHub Vendor Premium",
                        description:
                            "One-time Vendor Premium membership for unlimited orders and product publishing.",
                    },
                },
                quantity: 1,
            };
            let resolvedPriceId = "usd_5000_one_time";

            if (process.env.STRIPE_PRICE_ID) {
                try {
                    const configuredPrice = await getPremiumPrice();
                    if (
                        configuredPrice?.active &&
                        configuredPrice?.type === "one_time" &&
                        String(configuredPrice?.currency || "").toLowerCase() ===
                            PREMIUM_CURRENCY &&
                        configuredPrice?.unit_amount === PREMIUM_UNIT_AMOUNT
                    ) {
                        lineItem = {
                            price: configuredPrice.id,
                            quantity: 1,
                        };
                        resolvedPriceId = configuredPrice.id;
                    }
                } catch {
                    // Fall back to explicit $50.00 USD price_data
                }
            }

            const session = await stripe.checkout.sessions.create({
                mode: "payment",
                customer_email: req.user.email,
                client_reference_id: req.user.id,
                line_items: [lineItem],
                metadata: {
                    userId: req.user.id,
                    email: req.user.email,
                    product: "pizzahub_premium",
                    priceId: resolvedPriceId,
                },
                payment_intent_data: {
                    receipt_email: req.user.email,
                    metadata: {
                        userId: req.user.id,
                        email: req.user.email,
                        product: "pizzahub_premium",
                    },
                },
                success_url: `${clientUrl}/premium/success?session_id={CHECKOUT_SESSION_ID}`,
                cancel_url: `${clientUrl}/premium/cancel`,
            });

            return res.json({
                success: true,
                url: session.url,
                sessionId: session.id,
            });
        } catch (error) {
            console.error(
                "Create checkout session error:",
                error?.message || error
            );
            return res.status(502).json({
                success: false,
                message: "Unable to start checkout right now.",
            });
        }
    }
);

router.post("/api/stripe/verify-payment", requireAuth, async (req, res) => {
    try {
        const rawSessionId =
            req.body?.sessionId ?? req.body?.session_id ?? "";
        const sessionId =
            typeof rawSessionId === "string" ? rawSessionId.trim() : "";

        if (!sessionId || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid checkout session ID.",
            });
        }

        const stripe = getStripe();
        const price = {
            id: sessionPriceIdFromEnvOrDefault(),
            unit_amount: PREMIUM_UNIT_AMOUNT,
            currency: PREMIUM_CURRENCY,
            type: "one_time",
            active: true,
        };

        function sessionPriceIdFromEnvOrDefault() {
            return process.env.STRIPE_PRICE_ID || "usd_5000_one_time";
        }

        let session;
        let lineItems;

        try {
            session = await stripe.checkout.sessions.retrieve(sessionId, {
                expand: ["payment_intent"],
            });

            lineItems = await stripe.checkout.sessions.listLineItems(
                sessionId,
                {
                    limit: 10,
                    expand: ["data.price"],
                }
            );
        } catch (stripeError) {
            if (stripeError?.type === "StripeInvalidRequestError") {
                return res.status(400).json({
                    success: false,
                    message: "Checkout session could not be found.",
                });
            }
            throw stripeError;
        }

        if (session.client_reference_id !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: "This checkout session belongs to another account.",
            });
        }

        if (
            session.metadata?.userId !== req.user.id ||
            session.metadata?.product !== "pizzahub_premium"
        ) {
            return res.status(400).json({
                success: false,
                message: "Checkout metadata does not match this premium purchase.",
            });
        }

        const metadataEmail = String(session.metadata?.email || "")
            .trim()
            .toLowerCase();

        if (!metadataEmail || metadataEmail !== req.user.email.toLowerCase()) {
            return res.status(400).json({
                success: false,
                message: "Checkout email does not match the authenticated account.",
            });
        }

        if (session.mode !== "payment") {
            return res.status(400).json({
                success: false,
                message: "Checkout session is not a one-time payment.",
            });
        }

        if (session.status !== "complete" || session.payment_status !== "paid") {
            return res.status(409).json({
                success: false,
                code: "PAYMENT_NOT_COMPLETED",
                message:
                    session.payment_status === "unpaid"
                        ? "Payment has not been completed yet. Please finish checkout and try again."
                        : "This checkout session has not been paid.",
            });
        }

        if (
            session.amount_total !== price.unit_amount ||
            String(session.currency).toLowerCase() !==
                String(price.currency).toLowerCase()
        ) {
            return res.status(400).json({
                success: false,
                message: "Payment amount or currency does not match premium pricing.",
            });
        }

        const items = lineItems?.data || [];

        if (items.length !== 1) {
            return res.status(400).json({
                success: false,
                message: "Checkout must contain exactly one premium item.",
            });
        }

        const item = items[0];
        const itemPrice =
            typeof item.price === "object" && item.price ? item.price : null;
        const itemPriceId = itemPrice?.id || (typeof item.price === "string" ? item.price : null);

        if (Number(item.quantity) !== 1) {
            return res.status(400).json({
                success: false,
                message: "Checkout line item does not match the premium product.",
            });
        }

        if (
            itemPrice &&
            (itemPrice.type !== "one_time" ||
                itemPrice.unit_amount !== price.unit_amount ||
                String(itemPrice.currency).toLowerCase() !==
                    String(price.currency).toLowerCase())
        ) {
            return res.status(400).json({
                success: false,
                message: "Premium item pricing does not match the configured price.",
            });
        }

        const paymentIntent =
            typeof session.payment_intent === "object" &&
            session.payment_intent
                ? session.payment_intent
                : null;
        const paymentIntentId =
            paymentIntent?.id ||
            (typeof session.payment_intent === "string"
                ? session.payment_intent
                : null);

        if (paymentIntent?.status && paymentIntent.status !== "succeeded") {
            return res.status(409).json({
                success: false,
                code: "PAYMENT_NOT_COMPLETED",
                message: "Payment has not succeeded yet.",
            });
        }

        const userObjectId = toValidObjectId(req.user.id);

        if (!userObjectId) {
            return res.status(400).json({
                success: false,
                message: "Invalid account identifier.",
            });
        }

        const existingPayment = await payments.findOne({
            stripeSessionId: session.id,
        });

        if (existingPayment?.verified === true) {
            let freshUser = await users.findOne({ _id: userObjectId });

            if (
                existingPayment.premiumActivated === true &&
                freshUser &&
                freshUser.premium !== true
            ) {
                const now = new Date();
                await users.updateOne(
                    { _id: userObjectId, premium: { $ne: true } },
                    {
                        $set: {
                            premium: true,
                            premiumActivatedAt: now,
                            premiumSessionId: session.id,
                            premiumPriceId: price.id,
                            updatedAt: now,
                        },
                    }
                );
                freshUser = await users.findOne({ _id: userObjectId });
            }

            return res.json({
                success: true,
                verified: true,
                alreadyVerified: true,
                premium: freshUser?.premium === true,
                user: freshUser
                    ? sanitizeUser({
                          ...freshUser,
                          id: String(freshUser._id),
                      })
                    : req.user,
                payment: serializePayment(existingPayment),
            });
        }

        const now = new Date();
        const sessionCreatedAt = new Date(
            (session.created || Math.floor(Date.now() / 1000)) * 1000
        );

        const paymentDoc = {
            userId: req.user.id,
            userName: req.user.name,
            userEmail: req.user.email,
            stripeSessionId: session.id,
            stripePaymentIntentId: paymentIntentId,
            priceId: price.id,
            quantity: 1,
            amount: session.amount_total,
            currency: session.currency,
            paymentStatus: session.payment_status,
            sessionStatus: session.status,
            mode: session.mode,
            createdAt: sessionCreatedAt,
            verified: false,
            verifiedAt: null,
            premiumActivated: false,
            premiumActivationNote: null,
        };

        try {
            await payments.updateOne(
                { stripeSessionId: session.id },
                { $setOnInsert: paymentDoc },
                { upsert: true }
            );
        } catch (error) {
            if (error?.code !== 11000) throw error;
        }

        const alreadyVerified = await payments.findOne({
            stripeSessionId: session.id,
            verified: true,
        });

        if (alreadyVerified) {
            const freshUser = await users.findOne({ _id: userObjectId });

            return res.json({
                success: true,
                verified: true,
                alreadyVerified: true,
                premium: freshUser?.premium === true,
                user: freshUser
                    ? sanitizeUser({
                          ...freshUser,
                          id: String(freshUser._id),
                      })
                    : req.user,
                payment: serializePayment(alreadyVerified),
            });
        }

        const currentUser = await users.findOne({ _id: userObjectId });
        let premiumActivatedNow = false;

        if (!currentUser) {
            return res.status(404).json({
                success: false,
                message: "Account not found.",
            });
        }

        if (currentUser.premium === true) {
            premiumActivatedNow =
                currentUser.premiumSessionId === session.id;
        } else {
            const updateResult = await users.updateOne(
                { _id: userObjectId, premium: { $ne: true } },
                {
                    $set: {
                        premium: true,
                        premiumActivatedAt: now,
                        premiumSessionId: session.id,
                        premiumPriceId: price.id,
                        updatedAt: now,
                    },
                }
            );

            premiumActivatedNow = updateResult.modifiedCount === 1;

            if (!premiumActivatedNow) {
                const latestUser = await users.findOne({ _id: userObjectId });
                premiumActivatedNow =
                    latestUser?.premiumSessionId === session.id;
            }
        }

        await payments.updateOne(
            { stripeSessionId: session.id },
            {
                $set: {
                    stripePaymentIntentId: paymentIntentId,
                    quantity: 1,
                    amount: session.amount_total,
                    currency: session.currency,
                    paymentStatus: session.payment_status,
                    sessionStatus: session.status,
                    mode: session.mode,
                    verified: true,
                    verifiedAt: now,
                    premiumActivated: premiumActivatedNow,
                    premiumActivationNote: premiumActivatedNow
                        ? "Premium activated by this verified payment."
                        : "Payment verified; account was already premium or premium was activated by another session.",
                },
            }
        );

        const [freshUser, updatedPayment] = await Promise.all([
            users.findOne({ _id: userObjectId }),
            payments.findOne({ stripeSessionId: session.id }),
        ]);

        return res.json({
            success: true,
            verified: true,
            premium: freshUser?.premium === true,
            premiumActivatedNow,
            alreadyPremiumBefore:
                currentUser.premium === true && !premiumActivatedNow,
            user: freshUser
                ? sanitizeUser({ ...freshUser, id: String(freshUser._id) })
                : req.user,
            payment: serializePayment(updatedPayment),
        });
    } catch (error) {
        console.error("Verify payment error:", error?.message || error);
        return res.status(502).json({
            success: false,
            message: "Unable to verify payment with Stripe right now.",
        });
    }
});

router.get(
    "/api/stripe/payment-status/:sessionId",
    requireAuth,
    async (req, res) => {
        try {
            const sessionId = String(req.params.sessionId || "").trim();

            if (!sessionId) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid checkout session ID.",
                });
            }

            const payment = await payments.findOne({
                stripeSessionId: sessionId,
            });

            if (!payment) {
                return res.status(404).json({
                    success: false,
                    message: "Payment record not found.",
                });
            }

            if (
                String(payment.userId) !== String(req.user.id) &&
                req.user.role !== "admin"
            ) {
                return res.status(403).json({
                    success: false,
                    message: "You cannot view this payment record.",
                });
            }

            return res.json({
                success: true,
                payment: serializePayment(payment),
            });
        } catch (error) {
            console.error("Payment status error:", error?.message || error);
            return res.status(500).json({
                success: false,
                message: "Unable to load payment status.",
            });
        }
    }
);

router.get(
    "/api/stripe/payment-records",
    requireAuth,
    requireRole("admin"),
    listPaymentsHandler
);

router.get("/api/payments/me", requireAuth, async (req, res) => {
    try {
        const docs = await payments
            .find({ userId: req.user.id })
            .sort({ createdAt: -1 })
            .limit(50)
            .toArray();

        return res.json({
            success: true,
            payments: docs.map(serializePayment),
        });
    } catch (error) {
        console.error("My payments error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to load your payment history.",
        });
    }
});

router.get("/api/premium/status", requireAuth, async (req, res) => {
    try {
        const latestPayment = await payments.findOne(
            { userId: req.user.id },
            { sort: { createdAt: -1 } }
        );

        return res.json({
            success: true,
            premium: req.user.premium,
            role: req.user.role,
            activatedAt: req.user.premiumActivatedAt,
            latestPayment: latestPayment
                ? serializePayment(latestPayment)
                : null,
        });
    } catch (error) {
        console.error("Premium status error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to load premium status.",
        });
    }
});

export async function handleStripeWebhook(req, res) {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!webhookSecret) {
        return res.status(500).json({
            success: false,
            message: "STRIPE_WEBHOOK_SECRET is not configured on the server.",
        });
    }

    const signature = req.headers["stripe-signature"];

    if (!signature) {
        return res.status(400).json({
            success: false,
            message: "Missing Stripe signature header.",
        });
    }

    let event;

    try {
        const stripe = getStripe();
        event = stripe.webhooks.constructEvent(
            req.body,
            signature,
            webhookSecret
        );
    } catch (err) {
        console.error("Stripe webhook signature verification failed:", err?.message || err);
        return res.status(400).json({
            success: false,
            message: "Invalid Stripe webhook signature.",
        });
    }

    if (event.type === "checkout.session.completed") {
        const session = event.data?.object;

        if (
            session?.mode === "payment" &&
            session?.payment_status === "paid" &&
            session?.metadata?.product === "pizzahub_premium"
        ) {
            const userId = session.metadata?.userId || session.client_reference_id;
            const userObjectId = toValidObjectId(userId);

            if (userObjectId) {
                const existingPayment = await payments.findOne({
                    stripeSessionId: session.id,
                });

                if (!existingPayment?.verified) {
                    const now = new Date();
                    const priceId =
                        session.metadata?.priceId ||
                        process.env.STRIPE_PRICE_ID ||
                        null;

                    await payments.updateOne(
                        { stripeSessionId: session.id },
                        {
                            $set: {
                                userId: String(userId),
                                userEmail: session.customer_email || session.metadata?.email || "",
                                stripeSessionId: session.id,
                                stripePaymentIntentId:
                                    typeof session.payment_intent === "string"
                                        ? session.payment_intent
                                        : session.payment_intent?.id || null,
                                amount: Number(session.amount_total || 0) / 100,
                                currency: session.currency || "usd",
                                paymentStatus: session.payment_status,
                                sessionStatus: session.status || "complete",
                                mode: session.mode,
                                verified: true,
                                verifiedAt: now,
                                premiumActivated: true,
                                updatedAt: now,
                            },
                            $setOnInsert: { createdAt: now },
                        },
                        { upsert: true }
                    );

                    await users.updateOne(
                        { _id: userObjectId, role: "vendor", premium: { $ne: true } },
                        {
                            $set: {
                                premium: true,
                                premiumActivatedAt: now,
                                premiumSessionId: session.id,
                                premiumPriceId: priceId,
                                updatedAt: now,
                            },
                        }
                    );
                }
            }
        }
    }

    return res.json({ received: true });
}

export default router;
