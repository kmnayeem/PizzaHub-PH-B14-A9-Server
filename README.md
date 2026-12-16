# 🍕 PizzaHub — Backend API

PizzaHub Server is the backend application for the PizzaHub online pizza marketplace. It provides server-side functionality for authentication, user management, pizza products, customer orders, vendor operations, administrative workflows, and payment integration.

The backend uses Node.js, Express, and MongoDB and is designed to work with the separate PizzaHub Client application.

## 🌐 Project Links

- **Live Website:** https://pizzahub-ruby-eta.vercel.app/
- **Deployed Backend:** https://server-side-kmabdullah.vercel.app/
- **Client Repository:** https://github.com/kmnayeem/PizzaHub-PH-B14-A9-Client
- **Server Repository:** https://github.com/kmnayeem/PizzaHub-PH-B14-A9-Server

## ✨ Key Features

### 🔐 Authentication and Authorization
- Better Auth integration.
- Email and password authentication.
- Google authentication when configured.
- Session and authentication management.
- Role-based access for customers, vendors, and administrators.
- Protected operations based on user permissions.

### 🍕 Product Management
- Create and manage pizza product records.
- Store product names, descriptions, prices, images, and locations.
- Support product submission and administrative approval workflows.
- Manage product approval statuses.
- Provide product data to the frontend.

### 📦 Order Management
- Handle customer order creation.
- Retrieve order information for authorized users.
- Support vendor order-management operations.
- Track order statuses.
- Associate orders with the relevant customers, vendors, and products.

### 🛡️ Administrative Operations
- Manage users and roles.
- Review submitted products.
- Approve or reject product submissions.
- Support administrative dashboard operations.
- Access relevant order and payment information where implemented.

### 💳 Stripe Integration
- Support configured Stripe checkout workflows.
- Process premium membership payments where enabled.
- Verify payment information on the backend.
- Store payment records.
- Update membership status following successful payment verification.

### 🖼️ Image Uploads
- Support product image uploads.
- Integrate with ImgBB when configured.
- Store hosted image URLs with relevant product information.
- Validate uploaded files according to the implemented upload rules.

### 🗄️ Database
- MongoDB integration.
- Persistent application data storage.
- User, product, order, and payment data management.
- Database queries for marketplace and dashboard operations.

### 🔒 Security
- Environment-based configuration.
- Cross-origin request configuration.
- Authentication and authorization checks.
- Request validation for supported operations.
- Server-side payment verification.

## 🛠️ Technology Stack

| Technology | Purpose |
|---|---|
| Node.js | JavaScript runtime |
| Express.js | Backend API framework |
| MongoDB | Database |
| Better Auth | Authentication |
| Stripe | Payment processing |
| ImgBB | Image hosting when configured |
| CORS | Cross-origin request handling |
| dotenv | Environment configuration |
| Vercel | Backend deployment |

Refer to `package.json` for the exact installed dependencies and versions.

## 📁 Project Structure

```text
PizzaHub-PH-B14-A9-Server/
├── src/
├── .gitignore
├── index.js
├── package.json
├── package-lock.json
└── README.md
```

The `index.js` file is the root-level application entry point. The `src/` directory contains the backend source code and supporting modules. Refer to the repository for the exact nested folders and files.

## ⚙️ Installation and Setup

### Prerequisites

- Node.js compatible with the project's dependencies.
- npm.
- Git.
- MongoDB Atlas or another compatible MongoDB deployment.
- Better Auth configuration.
- Google OAuth credentials if Google authentication is enabled.
- Stripe credentials for payment features.
- ImgBB API credentials if required by the image upload implementation.

### 1. Clone the repository

```bash
git clone https://github.com/kmnayeem/PizzaHub-PH-B14-A9-Server.git
cd PizzaHub-PH-B14-A9-Server
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env` file in the server project root.

The following is an example configuration. Verify every variable name against the actual backend source code before using it.

```env
PORT=8000

MONGODB_URI=your_mongodb_connection_string
MONGODB_DB_NAME=pizzaHub

BETTER_AUTH_SECRET=your_long_random_secret
BETTER_AUTH_URL=http://localhost:8000

CLIENT_URL=http://localhost:3000
TRUSTED_ORIGINS=http://localhost:3000

GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret

IMGBB_API_KEY=your_imgbb_api_key

STRIPE_SECRET_KEY=your_stripe_secret_key
STRIPE_PRICE_ID=your_stripe_price_id
```

#### Environment variable notes

- `PORT`: Server port, if read by the application.
- `MONGODB_URI`: MongoDB connection string.
- `MONGODB_DB_NAME`: Database name, if supported by the database configuration.
- `BETTER_AUTH_SECRET`: Better Auth secret.
- `BETTER_AUTH_URL`: Backend authentication base URL.
- `CLIENT_URL`: Frontend origin, if used by the server.
- `TRUSTED_ORIGINS`: Allowed authentication origins, if configured.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: Google OAuth credentials.
- `IMGBB_API_KEY`: ImgBB API key, if required.
- `STRIPE_SECRET_KEY` and `STRIPE_PRICE_ID`: Example Stripe variable names; use the exact names expected by the existing Stripe implementation.

**Important:** The example above is a template, not a verified list of every required environment variable. Remove unused variables and add any required variables defined in the actual source code.

Never commit real secrets to GitHub.

### 4. Start the development server

```bash
npm run dev
```

### 5. Start the production server

```bash
npm start
```

The commands above correspond to the development and production scripts identified for this repository. The server port depends on the application configuration.

## 🔌 API Overview

The backend supports the following major functional areas:

| API area | Purpose |
|---|---|
| Authentication | Registration, sign-in, and session management |
| Users | User information and account operations |
| Products | Pizza product creation, retrieval, and management |
| Orders | Customer ordering and vendor order management |
| Dashboard | Role-specific dashboard operations |
| Administration | User management and product approvals |
| Image uploads | Product image hosting and upload handling |
| Stripe | Checkout and payment-related operations |
| Premium membership | Membership status and associated features |

The precise endpoint paths, HTTP methods, request parameters, and response formats are defined by the registered routes in the backend source code.

## 🗄️ Database Configuration

PizzaHub uses MongoDB for persistent application data.

Depending on the implemented collections, the database supports:

- User and account information.
- Pizza product records.
- Customer orders.
- Payment records.
- Ratings and reviews where implemented.
- Premium membership information where implemented.

Before running the application, configure the database connection string, database permissions, and required MongoDB Atlas network access.

## 🚀 Deployment

The backend is deployed using Vercel.

To deploy the application:

1. Import the server repository into Vercel.
2. Configure all required environment variables.
3. Set the correct MongoDB connection string.
4. Configure the production authentication URL.
5. Configure the deployed frontend origin in CORS and authentication settings.
6. Add the necessary Google OAuth, Stripe, and image-hosting credentials.
7. Deploy the application.
8. Test authentication, product management, order workflows, and payment processing.

Redeploy when necessary after changing production environment variables.

## 🔐 Security Best Practices

- Keep private credentials in server-side environment variables.
- Never expose database credentials or Stripe secret keys to the client.
- Restrict CORS and authentication origins to trusted domains.
- Enforce role-based authorization on protected API routes.
- Validate incoming requests and uploaded files.
- Verify payments on the server before updating membership records.
- Use HTTPS in production.
- Keep dependencies updated.
- Never commit `.env` files or sensitive configuration.

## 👨‍💻 Author

**K. M. Nayeem**

- GitHub: https://github.com/kmnayeem


