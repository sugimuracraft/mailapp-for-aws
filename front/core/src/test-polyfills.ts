// Polyfill for global object required by some Node.js modules (e.g., buffer)
// in browser-based Karma tests.
if (typeof globalThis !== 'undefined' && typeof (globalThis as any).global === 'undefined') {
  (globalThis as any).global = globalThis;
}