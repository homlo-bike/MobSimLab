import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { buildVersion } from "../api/src/shared/buildVersion.ts";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

/** The version and build the About dialog shows (apps/api/src/shared/buildVersion.ts). */
const { version, build } = buildVersion(
  { version: process.env.MOBSIMLAB_VERSION, build: process.env.MOBSIMLAB_BUILD },
  pkg.version,
  () => {
    try {
      return execFileSync("git", ["describe", "--tags", "--always", "--dirty", "--match", "v*"], {
        cwd: fileURLToPath(new URL(".", import.meta.url)),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      // Not a git checkout (the image build): the package's version.
      return null;
    }
  },
);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Code shared with the API (apps/api/src/shared/README.md); the same alias is in tsconfig.json.
  resolve: { alias: { "@shared": fileURLToPath(new URL("../api/src/shared", import.meta.url)) } },
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_BUILD__: JSON.stringify(build),
  },
  // `ws`: the live connection of a shared project (apps/api/src/collab) goes through too.
  server: { proxy: { "/api": { target: "http://localhost:8080", ws: true } } },
  // The railway editor tests run the WebAssembly engine many times: 2 to 4 s locally, over 5 s on CI runners.
  test: {
    environment: "jsdom",
    pool: "vmThreads",
    setupFiles: ["test/setup-streams.ts", "test/setup-testing-library.ts"],
    include: ["test/**/*.test.{ts,tsx}"],
    testTimeout: 20_000,
  },
});
