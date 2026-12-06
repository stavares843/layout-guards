// @ts-check
const fs = require('node:fs');
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.FIXTURES_PORT || 4317);

// WebKit runs when it is installed (CI installs it); locally it is optional.
function hasWebkit() {
  try {
    return fs.existsSync(require('playwright-core').webkit.executablePath());
  } catch {
    return false;
  }
}

const projects = [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }];
if (process.env.LAYOUT_GUARDS_WEBKIT !== '0' && hasWebkit()) {
  // Only the browser specs: the Node-only ones gain nothing from a second engine.
  projects.push({
    name: 'webkit',
    testIgnore: ['**/report.spec.js', '**/package.spec.js', '**/cypress-register.spec.js', '**/types.spec.js'],
    use: { ...devices['Desktop Safari'] },
  });
}

module.exports = defineConfig({
  testDir: 'test',
  testMatch: '**/*.spec.js',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: 'node test/site/server.js',
    url: `http://127.0.0.1:${PORT}/`,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
  },
  projects,
});
