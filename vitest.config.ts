import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "backend",
          environment: "edge-runtime",
          include: ["convex/**/*.test.ts", "tests/*.test.ts"],
          env: {
            CLERK_JWT_ISSUER_DOMAIN: "https://test.clerk.accounts.dev",
            CLOUDINARY_CLOUD_NAME: "demo",
            CLOUDINARY_API_KEY: "key",
            CLOUDINARY_API_SECRET: "secret",
            CLERK_WEBHOOK_SECRET: "whsec_dGVzdCBzZWNyZXQ=",
          },
        },
      },
      {
        // Everything that can go wrong without a phone. Most modules under test
        // avoid React Native on purpose. components.test.tsx replaces it.
        // Metro finds images by their size, like brand@2x.png. Node doesn't, and
        // no test needs the picture itself.
        plugins: [
          {
            name: "image-paths",
            enforce: "pre",
            transform: (code) =>
              code.replace(/\brequire\(("[^"]+\.(?:png|svg)")\)/g, "$1"),
          },
        ],
        resolve: { alias: { "@": path.resolve(__dirname, "src") } },
        test: {
          name: "app",
          include: ["tests/app/**/*.test.{ts,tsx}"],
          setupFiles: ["tests/app/setup.ts"],
        },
      },
    ],
  },
});
