import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";

const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB_NAME || "pizzaHub";

if (!uri) {
    throw new Error("MONGODB_URI is missing from the server environment.");
}

export const mongoClient = new MongoClient(uri, {
    maxPoolSize: 20,
    minPoolSize: 1,
});

export const db = mongoClient.db(dbName);
export const dbNameValue = dbName;

let connectPromise = null;

async function ensureIndexesAndDefaults() {
    const products = db.collection("products");
    const orders = db.collection("orders");
    const payments = db.collection("payments");
    const ratings = db.collection("ratings");
    const users = db.collection("user");

    await Promise.all([
        products.createIndex({ status: 1, createdAt: -1 }),
        products.createIndex({ status: 1, averageRating: -1, ratingCount: -1, createdAt: -1 }),
        products.createIndex({ vendorId: 1, createdAt: -1 }),
        products.createIndex({ category: 1 }),
        orders.createIndex({ customerId: 1, createdAt: -1 }),
        orders.createIndex({ vendorId: 1, createdAt: -1 }),
        orders.createIndex({ status: 1 }),
        payments.createIndex({ stripeSessionId: 1 }, { unique: true }),
        payments.createIndex({ userId: 1, createdAt: -1 }),
        payments.createIndex({ verified: 1, createdAt: -1 }),
        ratings.createIndex({ productId: 1, customerId: 1 }, { unique: true }),
        ratings.createIndex({ productId: 1 }),
    ]);

    await users.updateMany(
        { role: { $exists: false } },
        { $set: { role: "customer" } }
    );

    await users.updateMany(
        { role: { $nin: ["customer", "vendor", "admin"] } },
        { $set: { role: "customer" } }
    );

    await users.updateMany(
        { premium: { $exists: false } },
        { $set: { premium: false } }
    );

    await users.updateMany(
        { premium: { $not: { $type: "bool" } } },
        { $set: { premium: false } }
    );

    await products.updateMany(
        { averageRating: { $exists: false } },
        { $set: { averageRating: 0 } }
    );

    await products.updateMany(
        { ratingCount: { $exists: false } },
        { $set: { ratingCount: 0 } }
    );
}

export function connectMongo() {
    if (!connectPromise) {
        connectPromise = mongoClient
            .connect()
            .then(async () => {
                await ensureIndexesAndDefaults();
                console.log(`MongoDB connected (database: ${dbName})`);
                return mongoClient;
            })
            .catch((error) => {
                connectPromise = null;
                throw error;
            });
    }

    return connectPromise;
}

export function getDb() {
    return db;
}

export function getCollections() {
    return {
        users: db.collection("user"),
        sessions: db.collection("session"),
        accounts: db.collection("account"),
        products: db.collection("products"),
        orders: db.collection("orders"),
        payments: db.collection("payments"),
        ratings: db.collection("ratings"),
    };
}

export function toObjectId(value) {
    if (value instanceof ObjectId) return value;
    if (typeof value === "string" && ObjectId.isValid(value)) {
        return new ObjectId(value);
    }
    return value;
}
