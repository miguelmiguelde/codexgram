type Env = {
  clerkKey?: string;
  convexUrl?: string;
  convexSiteUrl?: string;
};

/** The deployment name in `https://<name>.convex.cloud` or `.convex.site`. */
const deployment = (url: URL) => /^(.+)\.convex\.(cloud|site)$/.exec(url.host);

function parse(name: string, value: string, dev: boolean) {
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {}
  // Plain HTTP reaches a backend running on this computer.
  if (url?.protocol !== "https:" && !(dev && url?.protocol === "http:"))
    throw new Error(`${name} must be a full https:// address.`);
  return url;
}

/**
 * Checks the settings baked into the build. A wrong one would otherwise only
 * show up later, as photos that never load.
 */
export function readConfig(
  { clerkKey, convexUrl, convexSiteUrl }: Env,
  dev: boolean,
) {
  const missing = [
    !clerkKey && "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
    !convexUrl && "EXPO_PUBLIC_CONVEX_URL",
    !convexSiteUrl && "EXPO_PUBLIC_CONVEX_SITE_URL",
  ].filter(Boolean);
  if (!clerkKey || !convexUrl || !convexSiteUrl)
    throw new Error(`Set ${missing.join(" and ")} before starting Codexgram.`);
  const api = parse("EXPO_PUBLIC_CONVEX_URL", convexUrl, dev);
  const site = parse("EXPO_PUBLIC_CONVEX_SITE_URL", convexSiteUrl, dev);
  const [first, second] = [deployment(api), deployment(site)];
  if (first?.[2] === "site" || second?.[2] === "cloud")
    throw new Error(
      "EXPO_PUBLIC_CONVEX_URL ends in .convex.cloud, and EXPO_PUBLIC_CONVEX_SITE_URL in .convex.site.",
    );
  if (first && second && first[1] !== second[1])
    throw new Error(
      "EXPO_PUBLIC_CONVEX_URL and EXPO_PUBLIC_CONVEX_SITE_URL belong to different deployments.",
    );
  return {
    clerkKey,
    convexUrl,
    convexSiteUrl: convexSiteUrl.replace(/\/+$/, ""),
  };
}

function load() {
  try {
    // Expo replaces these names at build time, so they have to be spelled out.
    return {
      problem: "",
      config: readConfig(
        {
          clerkKey: process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY,
          convexUrl: process.env.EXPO_PUBLIC_CONVEX_URL,
          convexSiteUrl: process.env.EXPO_PUBLIC_CONVEX_SITE_URL,
        },
        __DEV__,
      ),
    };
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

export const { config, problem: configProblem } = load();
