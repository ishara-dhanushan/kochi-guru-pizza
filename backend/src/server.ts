// src/server.ts
import express from "express";
import cors from "cors";
import helmet from "helmet";
import connectDB from "@config/db";
import config from "@config/index";
import passport from "@config/passport";
import authRoutes from "@routes/authRoutes";
import menuRoutes from "@routes/menuRoutes";
import imageRoutes from "@routes/imageRoutes";
import orderRoutes from "@routes/orderRoutes";
import paymentRoutes from "@routes/paymentRoutes";

const app = express();
const port = config.PORT;

// Security middleware
app.use(helmet());

// CORS configuration
app.use(
  cors({
    origin: config.FRONTEND_URL,
    credentials: true
  })
);

// Body parser
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Initialize Passport
app.use(passport.initialize());

// Ensure MongoDB is connected before processing API requests.
// Existing connections are reused when the function instance is warm.
app.use("/v1", async (_req, res, next) => {
  try {
    await connectDB();

    next();
  } catch (error) {
    console.error(
      "MongoDB connection error:",
      error instanceof Error ? error.name : "Unknown error"
    );

    res.status(503).json({
      error: "Database temporarily unavailable",
      code: "DATABASE_UNAVAILABLE"
    });
  }
});

// A public callback must reach the current E2E process before payment tests run.
// This read-only marker exists only in E2E and contains no credentials.
if (config.NODE_ENV === "e2e" && process.env.E2E_RUN_ID) {
  app.get("/v1/payments/payhere/notify", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .json({ runId: process.env.E2E_RUN_ID });
  });
}

// Mount routes
app.use("/v1/auth", authRoutes);
app.use("/v1/menu", menuRoutes);
app.use("/v1/images", imageRoutes);
app.use("/v1/orders", orderRoutes);
app.use("/v1/payments", paymentRoutes);

// Root route
app.get("/", (req, res) => {
  res.send("Kochi Guru Pizza Backend is running");
});

// Export the app for Vercel
export default app;

// Start the HTTP listener only outside Vercel and automated tests.
// Supertest can test the exported Express app without opening a port.
if (!process.env.VERCEL && config.NODE_ENV !== "test") {
  // Restrict the E2E backend to the local machine.
  const host = config.NODE_ENV === "e2e" ? "127.0.0.1" : undefined;

  app.listen({ port, host }, () => {
    console.log(`Server running on http://${host ?? "localhost"}:${port}`);
    console.log(`Allowed CORS: `, config.FRONTEND_URL);
  });
}
