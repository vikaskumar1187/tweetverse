// Firefox exposes promise-based WebExtensions APIs through browser.
export function extensionApi() {
  return globalThis.browser ?? globalThis.chrome;
}

// Chrome supports limiting extension storage to trusted extension pages.
export async function protectLocalStorage() {
  const local=extensionApi()?.storage?.local;
  if(typeof local?.setAccessLevel!=='function')return;
  try{await local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});}
  catch{console.warn('Tweetverse could not restrict extension storage access.');}
}
