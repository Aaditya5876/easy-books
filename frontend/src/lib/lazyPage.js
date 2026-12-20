import { lazy } from 'react';

// Pages load on demand. After a new version is deployed, a browser still
// showing the old one may ask for a file that no longer exists; reloading
// once fetches the new version. The flag stops a reload loop if the file is
// missing for another reason (then the error page shows as usual).
const RELOAD_KEY = 'onebook.chunk-reload';

export function reloadOnceForNewVersion(storage = sessionStorage, reload = () => window.location.reload()) {
  if (storage.getItem(RELOAD_KEY)) return false;
  storage.setItem(RELOAD_KEY, String(Date.now()));
  reload();
  return true;
}

export function loadWithReload(factory, storage, reload) {
  return factory().then(
    (mod) => { try { (storage ?? sessionStorage).removeItem(RELOAD_KEY); } catch { /* private mode */ } return mod; },
    (err) => {
      // A reload is on its way; keep the loader showing until it happens.
      if (reloadOnceForNewVersion(storage, reload)) return new Promise(() => {});
      throw err;
    },
  );
}

export default function lazyPage(factory) {
  return lazy(() => loadWithReload(factory));
}
