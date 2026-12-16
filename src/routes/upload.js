import { Router } from "express";
import multer from "multer";

const router = Router();
const storage = multer.memoryStorage();

const upload = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1,
    },
});

function detectImageMime(buffer) {
    if (!buffer || buffer.length < 12) return null;

    if (
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
    ) {
        return "image/jpeg";
    }

    if (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
    ) {
        return "image/png";
    }

    const riff = buffer.subarray(0, 4).toString("ascii");
    const webp = buffer.subarray(8, 12).toString("ascii");

    if (riff === "RIFF" && webp === "WEBP") {
        return "image/webp";
    }

    return null;
}

export async function uploadHandler(req, res) {
    try {
        if (!process.env.IMGBB_API_KEY) {
            return res.status(500).json({
                success: false,
                message: "Image upload service is not configured.",
            });
        }

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please select an image to upload.",
            });
        }

        const detectedMime = detectImageMime(req.file.buffer);

        if (!detectedMime) {
            return res.status(400).json({
                success: false,
                message: "Only valid JPG, PNG, and WEBP images are allowed.",
            });
        }

        const formData = new FormData();
        const imageBlob = new Blob([req.file.buffer], {
            type: detectedMime,
        });

        formData.append("image", imageBlob, req.file.originalname || "image");

        const imgbbResponse = await fetch(
            `https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`,
            {
                method: "POST",
                body: formData,
                cache: "no-store",
            }
        );

        const responseText = await imgbbResponse.text();
        let result;

        try {
            result = JSON.parse(responseText);
        } catch {
            console.error("ImgBB returned a non-JSON response.");
            return res.status(502).json({
                success: false,
                message: "Invalid response from the image host.",
            });
        }

        if (!imgbbResponse.ok || !result.success || !result.data?.url) {
            console.error(
                "ImgBB upload failed:",
                result?.error?.message || "Unknown ImgBB error"
            );

            return res.status(502).json({
                success: false,
                message:
                    result?.error?.message ||
                    "The image host could not upload this image.",
            });
        }

        return res.status(200).json({
            success: true,
            url: result.data.url,
        });
    } catch (error) {
        console.error("Image upload error:", error?.message || error);
        return res.status(500).json({
            success: false,
            message: "An error occurred while uploading the image.",
        });
    }
}

export const uploadMiddleware = (req, res, next) => {
    upload.single("image")(req, res, (error) => {
        if (!error) return next();

        if (error instanceof multer.MulterError) {
            if (error.code === "LIMIT_FILE_SIZE") {
                return res.status(413).json({
                    success: false,
                    message: "Image must be smaller than 5 MB.",
                });
            }

            return res.status(400).json({
                success: false,
                message: error.message || "Image upload failed.",
            });
        }

        return res.status(400).json({
            success: false,
            message: error?.message || "Image upload failed.",
        });
    });
};

export default router;
