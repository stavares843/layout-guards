const { defineConfig } = require('cypress');

module.exports = defineConfig({
  e2e: {
    baseUrl: `http://127.0.0.1:${process.env.FIXTURES_PORT || 4318}`,
    specPattern: 'test/cypress/e2e/**/*.cy.js',
    supportFile: 'test/cypress/support.js',
    video: false,
    screenshotOnRunFailure: false,
  },
});
