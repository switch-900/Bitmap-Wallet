/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  moduleNameMapper: {
    // Allow tests to import from src/ via relative paths as webpack would resolve
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      tsconfig: 'tsconfig.json',
      // Disable type checking in tests for speed; tsc handles that
      diagnostics: false,
    }],
    // Treat .worker.js files as raw strings like webpack does
    '\\.worker\\.js$': '<rootDir>/tests/__transforms__/rawString.js',
  },
  transformIgnorePatterns: [
    // Allow transforming ESM-only node_modules that Jest can't consume raw
    'node_modules/(?!(@bitcoinerlab|tiny-secp256k1)/)',
  ],
  // Global setup for crypto polyfill (Web Crypto API in Node ≥ 15)
  setupFiles: ['<rootDir>/tests/setup.ts'],
  // Generous timeout for crypto-heavy tests (PBKDF2 600k iters)
  testTimeout: 30000,
};
