import { defineConfig } from "@playwright/test"

// Chromium is pinned by this fixture's lockfile; other browsers run only on promotion.
const ciReport = process.env.MORPHEUS_CI_REPORT

export default defineConfig({
  testDir: "tests",
  timeout: 30_000,
  fullyParallel: true,
  workers: 1,
  reporter: ciReport ? [["list"], ["json", { outputFile: ciReport }]] : "list",
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  use: {
    baseURL: "http://127.0.0.1:4137",
    headless: true,
  },
  webServer: {
    command: "node ./serve.mjs",
    url: "http://127.0.0.1:4137/en/",
    reuseExistingServer: true,
    timeout: 30_000,
  },
})
