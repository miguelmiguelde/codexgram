import presence from "@convex-dev/presence/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // Optional so the rest of the backend deploys before Cloudinary is set up.
    CLOUDINARY_CLOUD_NAME: v.optional(v.string()),
    CLOUDINARY_API_KEY: v.optional(v.string()),
    CLOUDINARY_API_SECRET: v.optional(v.string()),
    // "chat" or "all" stops new uploads. Existing photos keep working.
    PHOTO_UPLOADS_PAUSED: v.optional(v.string()),
    // Only needed once Expo is set to refuse pushes without one.
    EXPO_ACCESS_TOKEN: v.optional(v.string()),
    // Lets Clerk report deleted accounts to /clerk-webhook.
    CLERK_WEBHOOK_SECRET: v.optional(v.string()),
  },
});
app.use(rateLimiter);
app.use(presence);

export default app;
