// import express from 'express';
// import { MongoClient, ObjectId } from 'mongodb';
// import cors from 'cors';
// import 'dotenv/config'

// const app = express()
// const port = process.env.PORT || 8000;

// // middleware
// app.use(cors())
// app.use(express.json())


// const client = new MongoClient(process.env.MONGODB_URI);

// export async function connectToMongoDB() {
//   try {
//     await client.connect();
//     console.log("You successfully connected to MongoDB!");
//     return client;
//   } catch (err) {
//     console.dir(err);
//   }
// }

// connectToMongoDB();


// const connectedClient = await connectToMongoDB();
// const db = connectedClient.db('pizzaHub');
// const users = db.collection('user');

// app.get('/', (req, res) => {
//     res.send('Simple CRUD Server is running')
// });


// app.get('/users', async (req, res) => {
//     const cursor = users.find({});
//     const allUsers = await cursor.toArray();
//     res.send(allUsers);
// })

// app.get('/users/:id', async (req, res) => {
//     console.log('params in the server', req.params)
//     const id = req.params.id;
//     const query = { _id: new ObjectId(id) }

//     const result = await users.findOne(query);
//     res.send(result);
// })

// app.post('/users', async (req, res) => {
//     const newUser = req.body;
//     console.log('Adding new user:', newUser);

//     const result = await users.insertOne(newUser);
//     res.send(result);
// })

// // update
// app.patch('/users/:id', async(req, res) =>{
//     const id = req.params.id;
//     const updatedUser = req.body;

//     console.log('Updating user with ID:', id, 'with data:', updatedUser);
//     const filter = {
//         _id: new ObjectId(id)
//     }
//     const options = { upsert: true };
//     const updateDoc = {
//         $set: {
//             name: updatedUser.name,
//             email: updatedUser.email
//         }
//     }

//     const result = await users.updateOne(filter, updateDoc, options);
//     res.send(result);

// })

// app.delete('/users/:id', async(req, res) =>{
//     const id = req.params.id;
//     const query = {_id: new ObjectId(id)}
//     const result = await users.deleteOne(query);
//     res.send(result);
// })



// app.listen(port, () => {
//     console.log(`Simple CRUD Server is running on port: ${port}`)
// })






import express from "express";
import { MongoClient, ObjectId } from "mongodb";
import cors from "cors";
import multer from "multer";
import "dotenv/config";

const app = express();
const port = process.env.PORT || 8000;

// Middleware
app.use(cors());
app.use(express.json());

// MongoDB
const client = new MongoClient(process.env.MONGODB_URI);

let users;

async function startServer() {
    try {
        await client.connect();

        console.log("You successfully connected to MongoDB!");

        const db = client.db("pizzaHub");
        users = db.collection("user");

        app.listen(port, () => {
            console.log(`PizzaHub server is running on port ${port}`);
        });
    } catch (error) {
        console.error("Failed to connect to MongoDB:", error);
        process.exit(1);
    }
}

// Multer: keep the uploaded image in memory.
const storage = multer.memoryStorage();

const upload = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024, // 5 MB
    },
});

// Health check
app.get("/", (req, res) => {
    res.send("PizzaHub server is running");
});

// Upload profile image to ImgBB
app.post("/upload", (req, res, next) => {
    upload.single("image")(req, res, (error) => {
        if (error) {
            if (error instanceof multer.MulterError) {
                if (error.code === "LIMIT_FILE_SIZE") {
                    return res.status(413).json({
                        success: false,
                        message: "Image must be smaller than 5 MB.",
                    });
                }
            }

            return res.status(400).json({
                success: false,
                message: error.message || "Image upload failed.",
            });
        }

        next();
    });
}, async (req, res) => {
    try {
        if (!process.env.IMGBB_API_KEY) {
            return res.status(500).json({
                success: false,
                message: "ImgBB API key is missing from the backend .env file.",
            });
        }

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Please select an image to upload.",
            });
        }

        const allowedTypes = [
            "image/jpeg",
            "image/png",
            "image/webp",
        ];

        if (!allowedTypes.includes(req.file.mimetype)) {
            return res.status(400).json({
                success: false,
                message: "Only JPG, PNG, and WEBP images are allowed.",
            });
        }

        const formData = new FormData();

        const imageBlob = new Blob([req.file.buffer], {
            type: req.file.mimetype,
        });

        formData.append("image", imageBlob, req.file.originalname);

        const imgbbResponse = await fetch(
            `https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`,
            {
                method: "POST",
                body: formData,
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
                message: "Invalid response from ImgBB.",
            });
        }

        if (!imgbbResponse.ok || !result.success || !result.data?.url) {
            console.error("ImgBB upload failed:", result);

            return res.status(502).json({
                success: false,
                message:
                    result.error?.message ||
                    "ImgBB could not upload the image.",
            });
        }

        return res.status(200).json({
            success: true,
            url: result.data.url,
        });
    } catch (error) {
        console.error("Image upload error:", error);

        return res.status(500).json({
            success: false,
            message: "An error occurred while uploading the image.",
        });
    }
});

// Get all users
app.get("/users", async (req, res) => {
    try {
        const allUsers = await users.find({}).toArray();
        res.json(allUsers);
    } catch (error) {
        console.error("Get users error:", error);
        res.status(500).json({ message: "Failed to fetch users." });
    }
});

// Get one user by ID
app.get("/users/:id", async (req, res) => {
    try {
        if (!ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid user ID." });
        }

        const result = await users.findOne({
            _id: new ObjectId(req.params.id),
        });

        if (!result) {
            return res.status(404).json({ message: "User not found." });
        }

        res.json(result);
    } catch (error) {
        console.error("Get user error:", error);
        res.status(500).json({ message: "Failed to fetch user." });
    }
});

// Add a user
app.post("/users", async (req, res) => {
    try {
        const newUser = req.body;
        const result = await users.insertOne(newUser);

        res.status(201).json(result);
    } catch (error) {
        console.error("Add user error:", error);
        res.status(500).json({ message: "Failed to add user." });
    }
});

// Update a user
app.patch("/users/:id", async (req, res) => {
    try {
        if (!ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid user ID." });
        }

        const updatedUser = req.body;

        const updateDoc = {
            $set: {
                ...(updatedUser.name !== undefined && {
                    name: updatedUser.name,
                }),
                ...(updatedUser.email !== undefined && {
                    email: updatedUser.email,
                }),
            },
        };

        const result = await users.updateOne(
            { _id: new ObjectId(req.params.id) },
            updateDoc
        );

        res.json(result);
    } catch (error) {
        console.error("Update user error:", error);
        res.status(500).json({ message: "Failed to update user." });
    }
});

// Delete a user
app.delete("/users/:id", async (req, res) => {
    try {
        if (!ObjectId.isValid(req.params.id)) {
            return res.status(400).json({ message: "Invalid user ID." });
        }

        const result = await users.deleteOne({
            _id: new ObjectId(req.params.id),
        });

        res.json(result);
    } catch (error) {
        console.error("Delete user error:", error);
        res.status(500).json({ message: "Failed to delete user." });
    }
});

// Start server after MongoDB connects
startServer();
