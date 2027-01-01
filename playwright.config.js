import { defineConfig, devices } from '@playwright/test';

// Installed Chrome and Edge are tested locally on Windows; CI uses the bundled engines only.
const branded = process.env.CI ? [] : [
  { name: 'windows-chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
  { name: 'windows-edge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
];

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: 'http://127.0.0.1:4173' },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    ...branded,
    { name: 'desktop-firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'desktop-safari', use: { ...devices['Desktop Safari'] } },
    { name: 'laptop-1366', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } } },
    { name: 'desktop-hidpi-1920', use: { ...devices['Desktop Firefox HiDPI'], viewport: { width: 1920, height: 1080 } } },
    { name: 'ipad-portrait', use: { ...devices['iPad (gen 7)'] } },
    { name: 'ipad-pro-landscape', use: { ...devices['iPad Pro 11 landscape'] } },
    { name: 'android-tablet', use: { ...devices['Galaxy Tab S4'] } },
    { name: 'iphone-se', use: { ...devices['iPhone SE'] } },
    { name: 'iphone-se-landscape', use: { ...devices['iPhone SE landscape'] } },
    { name: 'iphone-15-pro-max', use: { ...devices['iPhone 15 Pro Max'] } },
    { name: 'iphone-15-pro-max-landscape', use: { ...devices['iPhone 15 Pro Max landscape'] } },
    { name: 'android-pixel-7', use: { ...devices['Pixel 7'] } },
    { name: 'android-landscape', use: { ...devices['Pixel 7 landscape'] } },
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
  },
});
