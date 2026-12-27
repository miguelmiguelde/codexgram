import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "backend",
          environment: "edge-runtime",
          include: ["convex/**/*.test.ts", "tests/backend.test.ts"],
          env: {
            CLERK_JWT_ISSUER_DOMAIN: "https://test.clerk.accounts.dev",
            CLOUDINARY_CLOUD_NAME: "demo",
            CLOUDINARY_API_KEY: "key",
            CLOUDINARY_API_SECRET: "secret",
          },
        },
      },
      {
        // Everything that can go wrong without a phone. The modules under test
        // avoid React Native on purpose.
        resolve: { alias: { "@": path.resolve(__dirname, "src") } },
        test: { name: "app", include: ["tests/app/**/*.test.ts"] },
      },
    ],
  },
});
