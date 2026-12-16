import { Router } from "express";
import { requireAuth, requireRole, sanitizeUser } from "../middleware/auth.js";
import { getCollections, toObjectId } from "../db.js";
import { isValidHttpUrl, toValidObjectId } from "../utils/helpers.js";

const router = Router();
const { users } = getCollections();

router.get("/api/users/me", requireAuth, (req, res) => {
    return res.json({ success: true, user: req.user });
});

router.patch("/api/users/me", requireAuth, async (req, res) => {
    try {
        const body = req.body || {};
        const updates = {};

        if (body.name !== undefined) {
            if (typeof body.name !== "string") {
                return res.status(400).json({
                    success: false,
                    message: "Name must be text.",
                });
            }

            const name = body.name.trim();

            if (name.length < 2 || name.length > 80) {
                return res.status(400).json({
                    success: false,
                    message: "Name must be between 2 and 80 characters.",
                });
            }

            updates.name = name;
        }

        if (body.image !== undefined) {
            if (body.image === null || body.image === "") {
                updates.image = null;
            } else if (
                typeof body.image === "string" &&
                body.image.length <= 2048 &&
                isValidHttpUrl(body.image)
            ) {
                updates.image = body.image;
            } else {
                return res.status(400).json({
                    success: false,
                    message: "Please provide a valid image URL.",
                });
            }
        }

        if (body.location !== undefined) {
            if (typeof body.location !== "string") {
                return res.status(400).json({
                    success: false,
                    message: "Location must be text.",
                });
            }

            const location = body.location.trim();

            if (location.length > 120) {
                return res.status(400).json({
                    success: false,
                    message: "Location must be 120 characters or less.",
                });
            }

            updates.location = location;
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                success: false,
                message: "No supported profile fields were provided.",
            });
        }

        updates.updatedAt = new Date();

        const userObjectId = toValidObjectId(req.user.id);

        if (!userObjectId) {
            return res.status(400).json({
                success: false,
                message: "Invalid account identifier.",
            });
        }

        const result = await users.updateOne(
            { _id: userObjectId },
            { $set: updates }
        );

        if (result.matchedCount === 0) {
            return res.status(404).json({
                success: false,
                message: "Account not found.",
            });
        }

        const fresh = await users.findOne({ _id: userObjectId });

        return res.json({
            success: true,
            user: sanitizeUser({ ...fresh, id: String(fresh._id) }),
        });
    } catch (error) {
        console.error("Profile update error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "Unable to update profile.",
        });
    }
});

router.get("/users", requireAuth, requireRole("admin"), async (req, res) => {
    try {
        const allUsers = await users.find({}).toArray();
        return res.json(allUsers.map(sanitizeUser));
    } catch (error) {
        console.error("Get users error:", error?.message || error);
        return res.status(500).json({ message: "Failed to fetch users." });
    }
});

router.get(
    "/users/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({ message: "Invalid user ID." });
            }

            const result = await users.findOne({ _id: objectId });

            if (!result) {
                return res.status(404).json({ message: "User not found." });
            }

            return res.json(sanitizeUser({ ...result, id: String(result._id) }));
        } catch (error) {
            console.error("Get user error:", error?.message || error);
            return res.status(500).json({ message: "Failed to fetch user." });
        }
    }
);

router.patch(
    "/users/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({ message: "Invalid user ID." });
            }

            const body = req.body || {};
            const updates = {};

            if (typeof body.name === "string") {
                const name = body.name.trim();
                if (name.length >= 2 && name.length <= 80) {
                    updates.name = name;
                }
            }

            if (body.image === null || body.image === "") {
                updates.image = null;
            } else if (
                typeof body.image === "string" &&
                isValidHttpUrl(body.image)
            ) {
                updates.image = body.image;
            }

            if (Object.keys(updates).length === 0) {
                return res.status(400).json({
                    message: "No supported fields were provided.",
                });
            }

            updates.updatedAt = new Date();

            const result = await users.updateOne(
                { _id: objectId },
                { $set: updates }
            );

            return res.json(result);
        } catch (error) {
            console.error("Update user error:", error?.message || error);
            return res.status(500).json({ message: "Failed to update user." });
        }
    }
);

router.delete(
    "/users/:id",
    requireAuth,
    requireRole("admin"),
    async (req, res) => {
        try {
            const objectId = toValidObjectId(req.params.id);

            if (!objectId) {
                return res.status(400).json({ message: "Invalid user ID." });
            }

            const result = await users.deleteOne({ _id: objectId });
            return res.json(result);
        } catch (error) {
            console.error("Delete user error:", error?.message || error);
            return res.status(500).json({ message: "Failed to delete user." });
        }
    }
);

export default router;
