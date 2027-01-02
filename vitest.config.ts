import { transformAsync } from "@babel/core";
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
      {
        // Metro runs the React Compiler, which can read a value earlier than the
        // code does. The tests above don't, as they change what the server has
        // behind React's back, and compiled code then sees no reason to render.
        plugins: [
          {
            name: "react-compiler",
            enforce: "pre",
            async transform(code, id) {
              if (!/\/src\/.*\.tsx?$/.test(id)) return;
              const result = await transformAsync(code, {
                filename: id,
                configFile: false,
                babelrc: false,
                sourceMaps: true,
                parserOpts: { plugins: ["typescript", "jsx"] },
                plugins: ["babel-plugin-react-compiler"],
              });
              return { code: result!.code!, map: result!.map };
            },
          },
        ],
        resolve: { alias: { "@": path.resolve(__dirname, "src") } },
        test: {
          name: "compiled",
          include: ["tests/compiled/**/*.test.tsx"],
          setupFiles: ["tests/app/setup.ts"],
        },
      },
    ],
  },
});
