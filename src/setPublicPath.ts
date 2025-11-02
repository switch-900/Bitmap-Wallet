// Ensure webpack loads any runtime chunks or assets from the extension root.
// This avoids "Automatic publicPath is not supported in this browser" in MV3 contexts
// like service workers and content scripts.

// eslint-disable-next-line @typescript-eslint/no-unused-vars
declare let __webpack_public_path__: string;

try {
  // In extension contexts, this returns chrome-extension://<id>/
  const base = (chrome && chrome.runtime && chrome.runtime.getURL) ? chrome.runtime.getURL('/') : '/';
  // @ts-ignore - this is set by webpack at runtime
  __webpack_public_path__ = base;
} catch {
  // Fallback to root; inpage should not import this file.
  // @ts-ignore
  __webpack_public_path__ = '/';
}
