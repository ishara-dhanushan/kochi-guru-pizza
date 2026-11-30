import type { NextConfig } from "next";

const e2eMode = process.env.E2E_TEST_MODE === "true";
const e2eOrigin =
  e2eMode && process.env.E2E_FRONTEND_URL
    ? new URL(process.env.E2E_FRONTEND_URL)
    : null;

const nextConfig: NextConfig = {
  // Isolate Playwright build files from normal Next.js development.
  ...(e2eMode
    ? {
        distDir: ".next-e2e",
        ...(e2eOrigin ? { allowedDevOrigins: [e2eOrigin.hostname] } : {}),
        // Prove that a tunnel serves this run, not the application deployment.
        async headers() {
          return [
            {
              source: "/",
              headers: [
                { key: "X-E2E-Run-Id", value: process.env.E2E_RUN_ID ?? "" }
              ]
            }
          ];
        }
      }
    : {}),

  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**"
      },
      {
        protocol: "http",
        hostname: "**"
      }
    ]
  }
};

export default nextConfig;
