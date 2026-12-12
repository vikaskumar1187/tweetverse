// Firefox exposes promise-based WebExtensions APIs through browser.
export function extensionApi() {
  return globalThis.browser ?? globalThis.chrome;
}
