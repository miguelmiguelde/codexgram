import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const secret = [
  ".env",
  ".env.local",
  ".env.production",
  ".clerk/keys",
  ".convex/local/config.json",
  "codexgram-firebase-adminsdk-fbsvc-0123456789.json",
  "service-account.json",
  "my-service-account-key.json",
  "google_service_account.json",
  "serviceAccountKey.json",
  "pc-api-serviceaccount.json",
  "keys/service-account.json",
  "credentials.json",
  "credentials/upload.keystore",
  "release.jks",
  "AuthKey_ABC.p8",
  "push.p12",
  "server.key",
  "server.pem",
  "app.mobileprovision",
];
const needed = ["google-services.json", "app.json", "eas.json", "package.json"];

/** Git's own answer, without this computer's or this project's settings. */
function ignoredBy(file: string, names: string[]) {
  const folder = mkdtempSync(join(tmpdir(), "ignored-"));
  const git = (args: string[], input?: string) =>
    execFileSync("git", ["-C", folder, ...args], {
      input,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        // As on the computers that build it.
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "core.ignorecase",
        GIT_CONFIG_VALUE_0: "false",
      } as unknown as NodeJS.ProcessEnv,
    });
  try {
    git(["init", "-q"]);
    copyFileSync(file, join(folder, ".gitignore"));
    // Finding none counts as a failure for Git, so one always is.
    const found = git(
      ["check-ignore", "--no-index", "--stdin"],
      ["node_modules/x", ...names].join("\n"),
    );
    return found.trim().split("\n").slice(1);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

describe.each([".gitignore", ".easignore"])("%s", (file) => {
  test("leaves out every private file", () => {
    expect(ignoredBy(file, secret)).toEqual(secret);
  });

  test("but not what a build needs", () => {
    expect(ignoredBy(file, needed)).toEqual([]);
  });
});
