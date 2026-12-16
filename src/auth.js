import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { db, mongoClient } from "./db.js";

const configuredOrigins = [
    process.env.CLIENT_URL || "http://localhost:3000",
    ...(process.env.TRUSTED_ORIGINS || "").split(","),
]
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);

export const auth = betterAuth({
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL:
        process.env.BETTER_AUTH_URL ||
        `http://localhost:${process.env.PORT || 8000}`,
    trustedOrigins: [...new Set(configuredOrigins)],
    plugins: [jwt()],
    session: {
        cookieCache: {
            enabled: true,
            strategy: "jwt",
            maxAge: 7 * 24 * 60 * 60,
        },
    },
    emailAndPassword: {
        enabled: true,
        autoSignIn: false,
    },
    socialProviders: {
        google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        },
    },
    user: {
        additionalFields: {
            role: {
                type: "string",
                required: false,
                defaultValue: "customer",
                input: true,
            },
            premium: {
                type: "boolean",
                required: false,
                defaultValue: false,
                input: false,
            },
        },
    },
    databaseHooks: {
        user: {
            create: {
                before: async (user) => {
                    const requestedRole =
                        typeof user.role === "string" ? user.role : "";
                    const safeRole =
                        requestedRole === "vendor" ? "vendor" : "customer";

                    return {
                        data: {
                            ...user,
                            role: safeRole,
                            premium: false,
                        },
                    };
                },
            },
        },
    },
    database: mongodbAdapter(db, {
        client: mongoClient,
    }),
});

export default auth;
