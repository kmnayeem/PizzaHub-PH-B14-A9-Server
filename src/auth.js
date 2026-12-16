import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { db, mongoClient, toObjectId } from "./db.js";
import { getAllowedOrigins, getBetterAuthUrl } from "./utils/helpers.js";

const configuredOrigins = getAllowedOrigins();
const authBaseUrl = getBetterAuthUrl();

const useSecureCookies =
    authBaseUrl.startsWith("https://") || Boolean(process.env.VERCEL);

export const auth = betterAuth({
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: authBaseUrl,
    trustedOrigins: [...new Set(configuredOrigins)],
    plugins: [jwt()],
    advanced: {
        useSecureCookies,
        defaultCookieAttributes: useSecureCookies
            ? {
                  sameSite: "none",
                  secure: true,
                  httpOnly: true,
              }
            : {
                  sameSite: "lax",
                  httpOnly: true,
              },
    },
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
        session: {
            create: {
                before: async (session) => {
                    const userDoc = await db.collection("user").findOne({
                        _id: toObjectId(session.userId),
                    });

                    if (userDoc?.disabled === true) {
                        throw new Error("This account has been deactivated.");
                    }

                    return { data: session };
                },
            },
        },
    },
    database: mongodbAdapter(db, {
        client: mongoClient,
    }),
});

export default auth;
