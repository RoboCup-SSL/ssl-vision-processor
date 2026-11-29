/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync } from "node:fs";

// The frontend's build, for the system report (src/lib/report/): the
// installed version of each runtime dependency, which can drift from
// package.json's range, and the Node that built it. No timestamp, so a
// rebuild of the same tree gives the same bundle.
const RUNTIME_PACKAGES = [
  "svelte",
  "flowbite-svelte",
  "@bufbuild/protobuf",
  "vite",
  "tailwindcss",
];

function installedVersion(name: string): string {
  try {
    const pkg = JSON.parse(
      readFileSync(`node_modules/${name}/package.json`, "utf8"),
    ) as { version?: string };

    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

const frontendBuild = {
  node: process.version,
  packages: Object.fromEntries(
    RUNTIME_PACKAGES.map((name) => [name, installedVersion(name)]),
  ),
};

// https://vite.dev/config/
export default defineConfig({
  // tailwindcss() must come before svelte() so Tailwind's own PostCSS-less
  // Vite transform sees .svelte files before vite-plugin-svelte compiles them.
  // Tests leave Tailwind out: they don't need the styles, and its dev-mode
  // transform rejects components' <style> blocks there. svelteTesting() acts
  // only under Vitest: component tests unmount after each test.
  plugins: [
    process.env["VITEST"] ? [] : tailwindcss(),
    svelte(),
    svelteTesting(),
  ],
  define: { __FRONTEND_BUILD__: JSON.stringify(frontendBuild) },
  // Unit tests (npm test): the logic in src/lib and scripts/, and components
  // through @testing-library/svelte. jsdom stands in for the browser;
  // Svelte's browser build keeps $state and $effect.root working in modules
  // under test.
  resolve: process.env["VITEST"] ? { conditions: ["browser"] } : undefined,
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "scripts/**/*.test.mjs"],
    setupFiles: ["src/test-setup.ts"],
    // npm run test:coverage: a report, not a gate.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,svelte}"],
      exclude: [
        "src/**/*.test.ts",
        "src/proto/**",
        "src/lib/generated/**",
        "src/test-setup.ts",
        "src/lib/testing/**",
      ],
      reporter: ["text-summary", "text", "html"],
    },
  },
  build: {
    // One bundle on purpose: the host serves it over the local network, so
    // splitting saves nothing. The default 500 kB warning only flags that.
    chunkSizeWarningLimit: 1000,
  },
  server: {
    // The Go host serves /api and /ws on :8080; everything else (this dev
    // server) is same-origin so no CORS handling is needed on either side.
    proxy: {
      "/api": "http://localhost:8080",
      "/ws": { target: "ws://localhost:8080", ws: true },
    },
  },
});
