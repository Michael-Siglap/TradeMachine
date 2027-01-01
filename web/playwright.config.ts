import { defineConfig, devices } from '@playwright/test'

const PORT = 8123
const python = process.env.PYTHON ?? 'python'

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  // One small server answers every test, so more workers only make it slower.
  workers: 4,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: 'phone.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    { name: 'phone', testMatch: 'phone.spec.ts', use: devices['Pixel 7'] },
  ],
  // Builds the site first, so the tests never run against an old version.
  webServer: {
    command: `npm run build --prefix web && ${python} -m tests.web_server --port ${PORT}`,
    cwd: '..',
    url: `http://127.0.0.1:${PORT}/api/markets`,
    reuseExistingServer: false,
    stdout: 'pipe', // So that build errors are shown.
  },
})
