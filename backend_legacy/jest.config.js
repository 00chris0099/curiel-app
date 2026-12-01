module.exports = {
    testEnvironment: 'node',
    globalSetup: '<rootDir>/scripts/verify-test-database.js',
    maxWorkers: 1,
    roots: ['<rootDir>/src'],
    testMatch: ['**/__tests__/**/*.test.js'],
    collectCoverage: false,
    verbose: true,
    forceExit: true,
    clearMocks: true,
    resetModules: true,
    testTimeout: 30000,
};
