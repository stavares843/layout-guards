import fs = require('node:fs');
import { defineConfig, devices, type Project } from '@playwright/test';

const PORT = Number(process.env.FIXTURES_PORT || 4317);

// WebKit runs when it is installed (CI installs it); locally it is optional.
function hasWebkit(): boolean {
  try {
    return fs.existsSync(require('playwright-core').webkit.executablePath());
  } catch {
    return false;
  }
}

const projects: Project[] = [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }];
if (process.env.LAYOUT_GUARDS_WEBKIT !== '0' && hasWebkit()) {
  // Only the browser specs: the Node-only ones gain nothing from a second engine.
  projects.push({
    name: 'webkit',
    testIgnore: ['**/report.spec.*', '**/package.spec.*', '**/cypress-register.spec.*', '**/types.spec.*'],
    use: { ...devices['Desktop Safari'] },
  });
}

export default defineConfig({
  testDir: 'test',
  testMatch: '**/*.spec.{js,ts}',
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
