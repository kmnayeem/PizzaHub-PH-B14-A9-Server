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

export async function getPremiumInfo() {
    const price = await getPremiumPrice();
    const product = await getPremiumProduct();

    return {
        priceId: price.id,
        unitAmount: price.unit_amount,
        amount: Number(price.unit_amount || 0) / 100,
        currency: price.currency,
        currencyLabel: String(price.currency || "").toUpperCase(),
        mode: price.type,
        isOneTime: price.type === "one_time",
        active: price.active === true,
        recurring: price.recurring || null,
        productId:
            typeof price.product === "string"
                ? price.product
                : price.product?.id || null,
        productName: product?.name || "PizzaHub Premium",
        productDescription: product?.description || null,
    };
}
