// @ts-check
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "desktop/runtime/**",
      "desktop/release/**",
      "apps/web/dist-static/**",
      "apps/web/dist-visual/**",
      "apps/web/playwright-report/**",
      "apps/web/test-results/**",
      "**/node_modules/**",
      "target/**",
      "**/*.d.ts",
      "worker/**",
      "crates/**",
      "apps/web/src/wasm/**",
      "apps/api/wasm/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "no-console": "error",
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
  {
    // The rules of React hooks in the web app: hooks called in the same order on every render, and every value
    // an effect, memo or callback reads named in its dependencies (a missing one shows stale data).
    files: ["apps/web/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      // An effect or memo that leaves a value out on purpose says why in an eslint-disable comment on that line.
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    // The desktop app's scripts and tests (CI) run in Node.js; its panel page runs in the app's window.
    files: ["desktop/scripts/**/*.mjs", "desktop/test/**/*.mjs"],
    languageOptions: {
      globals: { process: "readonly", console: "readonly", fetch: "readonly", setTimeout: "readonly" },
    },
  },
  {
    files: ["desktop/static/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: { window: "readonly", document: "readonly", navigator: "readonly" },
    },
  },
  {
    // Command-line scripts run by Node.js (the static viewer's build and add-projects tools, the screenshot tests' site).
    files: ["tools/**/*.mjs", "apps/web/e2e/**/*.mjs"],
    languageOptions: { globals: { process: "readonly", console: "readonly", Buffer: "readonly" } },
    rules: { "no-console": "off" },
  },
);
