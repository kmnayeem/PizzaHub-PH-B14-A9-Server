import express from 'express';
import { MongoClient, ObjectId } from 'mongodb';
import cors from 'cors';
import 'dotenv/config'

const app = express()
const port = process.env.PORT || 8000;

// middleware
app.use(cors())
app.use(express.json())


const client = new MongoClient(process.env.MONGODB_URI);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}

connectToMongoDB();


const connectedClient = await connectToMongoDB();
const db = connectedClient.db('pizzaHub');
const users = db.collection('users');

app.get('/', (req, res) => {
    res.send('Simple CRUD Server is running')
});


app.get('/users', async (req, res) => {
    const cursor = users.find({});
    const allUsers = await cursor.toArray();
    res.send(allUsers);
})

app.get('/users/:id', async (req, res) => {
    console.log('params in the server', req.params)
    const id = req.params.id;
    const query = { _id: new ObjectId(id) }

    const result = await users.findOne(query);
    res.send(result);
})

app.post('/users', async (req, res) => {
    const newUser = req.body;
    console.log('Adding new user:', newUser);

    const result = await users.insertOne(newUser);
    res.send(result);
})

// update
app.patch('/users/:id', async(req, res) =>{
    const id = req.params.id;
    const updatedUser = req.body;

    console.log('Updating user with ID:', id, 'with data:', updatedUser);
    const filter = {
        _id: new ObjectId(id)
    }
    const options = { upsert: true };
    const updateDoc = {
        $set: {
            name: updatedUser.name,
            email: updatedUser.email
        }
    }

    const result = await users.updateOne(filter, updateDoc, options);
    res.send(result);

})

app.delete('/users/:id', async(req, res) =>{
    const id = req.params.id;
    const query = {_id: new ObjectId(id)}
    const result = await users.deleteOne(query);
    res.send(result);
})



app.listen(port, () => {
    console.log(`Simple CRUD Server is running on port: ${port}`)
})