const { maxWorkers } = require('../config/jest.workers.cjs');

module.exports = {
  roots: ['<rootDir>/src'],
  testEnvironment: 'jsdom',
  testEnvironmentOptions: {
    url: 'http://127.0.0.1:18792',
  },
  moduleNameMapper: {
    '\\.(css)$': 'identity-obj-proxy',
    '\\.(jpg|jpeg|png|gif|eot|otf|webp|svg|ttf|woff|woff2)$': 'jest-file-loader',
    '^~/(.*)$': '<rootDir>/src/$1',
  },
  maxWorkers,
  restoreMocks: true,
  clearMocks: true,
  transform: {
    '\\.[jt]sx?$': 'babel-jest',
  },
  transformIgnorePatterns: [
    '/node_modules/(?!(@xyflow|@dagrejs|d3-.*|internmap|delaunator|robust-predicates|zustand|classcat|lucide-react|react-markdown|remark-.*|rehype-.*|unified|unist-.*|mdast-.*|hast-.*|micromark.*|vfile.*|bail|trough|devlop|is-.*|property-information|comma-separated-tokens|space-separated-tokens|html-url-attributes|decode-named-character-reference|character-entities)/)',
  ],
  setupFiles: ['<rootDir>/test/polyfills.js'],
  setupFilesAfterEnv: ['<rootDir>/test/setupTests.js'],
};
