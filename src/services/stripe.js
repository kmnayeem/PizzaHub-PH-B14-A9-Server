import Stripe from "stripe";

let stripeClient = null;
let premiumPricePromise = null;
let premiumProductPromise = null;

export function getStripePriceId() {
    const priceId = process.env.STRIPE_PRICE_ID;

    if (!priceId) {
        throw new Error("STRIPE_PRICE_ID is missing from the server environment.");
    }

    return priceId;
}

export function getStripe() {
    if (!stripeClient) {
        const secretKey = process.env.STRIPE_SECRET_KEY;

        if (!secretKey) {
            throw new Error(
                "STRIPE_SECRET_KEY is missing from the server environment."
            );
        }

        stripeClient = new Stripe(secretKey);
    }

    return stripeClient;
}

export function getPremiumPrice() {
    if (!premiumPricePromise) {
        const stripe = getStripe();
        const priceId = getStripePriceId();

        premiumPricePromise = stripe.prices
            .retrieve(priceId)
            .then((price) => {
                if (typeof price.product === "string") {
                    premiumProductPromise = stripe.products
                        .retrieve(price.product)
                        .catch(() => null);
                }
                return price;
            })
            .catch((error) => {
                premiumPricePromise = null;
                throw error;
            });
    }

    return premiumPricePromise;
}

export async function getPremiumProduct() {
    const price = await getPremiumPrice();

    if (typeof price.product === "object" && price.product) {
        return price.product;
    }

    if (!premiumProductPromise) return null;

    try {
        return await premiumProductPromise;
    } catch {
        return null;
    }
}

export const PREMIUM_UNIT_AMOUNT = 5000;
export const PREMIUM_CURRENCY = "usd";

export async function getPremiumInfo() {
    let price = null;
    let product = null;

    try {
        if (process.env.STRIPE_PRICE_ID) {
            price = await getPremiumPrice();
            product = await getPremiumProduct();
        }
    } catch {
        price = null;
        product = null;
    }

    const isUsdFifty =
        price &&
        String(price.currency || "").toLowerCase() === PREMIUM_CURRENCY &&
        price.unit_amount === PREMIUM_UNIT_AMOUNT;

    return {
        priceId: isUsdFifty ? price.id : null,
        unitAmount: PREMIUM_UNIT_AMOUNT,
        amount: PREMIUM_UNIT_AMOUNT / 100,
        currency: PREMIUM_CURRENCY,
        currencyLabel: "USD",
        mode: "one_time",
        isOneTime: true,
        active: isUsdFifty ? price.active === true : true,
        recurring: null,
        productId:
            isUsdFifty && typeof price.product === "string"
                ? price.product
                : isUsdFifty
                  ? price.product?.id || null
                  : null,
        productName: product?.name || "PizzaHub Vendor Premium",
        productDescription: product?.description || null,
    };
}
