# SAHA

SAHA is a full-stack saree and outfit rental platform. It provides a customer storefront, account and fit profiles, cart and checkout flows, rental inventory management, and an admin dashboard.

## Features

- Product browsing, categories, pricing, and availability
- User registration, login, and session-based authentication
- Fit-match profiles and fit recommendations
- Shopping cart and rental booking flow
- Razorpay payment integration and payment webhooks
- Order management and customer reviews
- Cloudinary image storage
- PIN code validation and delivery-estimate support
- Shipping integration with ShipPrime
- Admin tools for products, inventory units, pricing, bookings, and warehouse assignments
- Light and dark Tailwind CSS themes

## Tech Stack

- **Frontend:** React 18, React Router, Vite, TypeScript, Tailwind CSS
- **Backend:** Node.js, Express
- **Database:** MongoDB with Mongoose
- **Payments:** Razorpay
- **Media:** Cloudinary
- **Location and shipping:** Geoapify and ShipPrime
- **Testing:** Node.js test runner

## Project Structure

```text
.
├── client/          # React/Vite authentication and account application
├── vault-react/     # Additional React application build
├── public/          # Static storefront assets
├── server/
│   ├── models/      # Mongoose models
│   ├── routes/      # Express API routes and admin endpoints
│   ├── services/    # External integrations and business services
│   └── middleware/  # Authentication, CSRF, and security middleware
├── scripts/         # Admin and database maintenance scripts
├── tests/           # Fit-match and pricing tests
├── docs/            # Feasibility audits and project documentation
└── server.js        # Application entry point
```

## Prerequisites

- Node.js 18 or newer
- npm
- MongoDB or MongoDB Atlas
- Service accounts where applicable:
  - Razorpay
  - Cloudinary
  - Geoapify
  - ShipPrime
  - Hostinger or another SMTP provider

## Local Setup

1. Clone the repository:

```bash
git clone https://github.com/krishaa0801-source/SAHA.git
cd SAHA
```

2. Install the root and React client dependencies:

```bash
npm install
cd client && npm install
cd ..
```

3. Create the environment file:

```bash
cp .env.example .env
```

4. Update `.env` with your MongoDB connection string and service credentials. At minimum, configure:

```env
PORT=3000
NODE_ENV=development
MONGODB_URI=mongodb://localhost:27017/saha
SESSION_SECRET=replace-with-a-long-random-string
```

The available integration variables are documented in `.env.example`.

5. Build the frontend assets and start the server:

```bash
npm start
```

The application will run on `http://localhost:3000` unless `PORT` is changed.

## Environment Configuration

Important configuration groups include:

- `MONGODB_URI` and `SESSION_SECRET` for application data and sessions
- `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` for checkout
- `RAZORPAY_WEBHOOK_SECRET` for payment confirmation fallback
- `CLOUDINARY_URL` for product and review media
- `GEOAPIFY_API_KEY` for PIN code lookup and normalization
- `SHIPPRIME_API_KEY` and origin-address variables for delivery estimates and shipments
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, and `SMTP_PASS` for contact email

Keep real credentials in environment variables or the deployment platform. Never commit `.env` or production secrets.

## Available Scripts

| Command | Description |
| --- | --- |
| `npm start` | Builds frontend assets and starts the Express server |
| `npm run build` | Builds the React client, vault application, and Tailwind assets |
| `npm test` | Runs fit-match and pricing unit tests |
| `npm run test:integration` | Runs integration-enabled fit-match tests |
| `npm run make:admin` | Creates or updates an administrator account |
| `npm run seed:categories` | Seeds product categories |
| `npm run migrate:rod-positions` | Backfills rod positions |
| `npm run migrate:rod-assignments` | Migrates rod assignments |
| `npm run migrate:inventory-units` | Migrates products to physical inventory units |

## Testing

Run the local test suite:

```bash
npm test
```

Integration tests require the configuration described by `test:integration` and external test services where applicable:

```bash
npm run test:integration
```

## Deployment

Build all frontend assets and start the Node.js server:

```bash
npm run build
npm start
```

Configure the same environment variables listed in `.env.example` in the deployment platform. For a production deployment, use a persistent MongoDB database, HTTPS, secure session cookies, and production Razorpay/Cloudinary credentials.

## Documentation

Additional project documents are available in [`docs/`](docs/):

- Saha wardrobe presentation source
- Delivery and logistics feasibility audit
- Physical-unit inventory feasibility audit

## Contributing

Contributions are welcome. Before submitting a change:

1. Create a focused feature or fix branch.
2. Keep configuration and secrets in environment variables.
3. Run `npm test` and relevant build scripts.
4. Open a pull request describing the behavior change and test coverage.

## License

License terms have not been specified for this repository.
