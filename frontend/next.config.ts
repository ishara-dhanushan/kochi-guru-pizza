import type { NextConfig } from "next";

const e2eMode = process.env.E2E_TEST_MODE === "true";
const nextConfig: NextConfig = {
  // Isolate Playwright build files from normal Next.js development.
  ...(e2eMode
    ? {
        distDir: ".next-e2e",
        // Prove that the local frontend serves the current E2E run.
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
