// "Install OneBook": puts OneBook on the desktop / home screen as its own app
// window (a PWA). Staff and the parent/student portal install as two apps —
// each page points the browser at the right app details file (manifest).

export const PNG_SIZE = { appleTouch: 180 };

const isPortal = (p) => p === '/portal' || String(p || '').startsWith('/portal/');

export const manifestForPath = (pathname) => (isPortal(pathname) ? '/portal.webmanifest' : '/manifest.webmanifest');

// This device has the app: staff and portal are remembered separately. The
// browser doesn't reliably tell a page that its app is already installed, so
// without this the button could install a second copy.
export const installedKey = (pathname) => `onebook.appInstalled.${isPortal(pathname) ? 'portal' : 'staff'}`;

// iPhone/iPad Safari has no install dialog; an iPad on iPadOS 13+ says "Macintosh"
// but has a touch screen.
export const isIosDevice = (ua, maxTouchPoints) =>
  /iphone|ipad|ipod/i.test(ua || '') || (/macintosh/i.test(ua || '') && Number(maxTouchPoints) > 1);

// 'installed' (running as the app: hide the button) · 'already' (in the browser
// on a device that has the app: say so, don't install again) · 'prompt'
// (browser can install) · 'ios' (show Add to Home Screen steps) · 'none' (hide).
export function installMode({ standalone, hasPrompt, ios, knownInstalled = false }) {
  if (standalone) return 'installed';
  if (knownInstalled) return 'already';
  if (hasPrompt) return 'prompt';
  if (ios) return 'ios';
  return 'none';
}

// ── Browser side ───────────────────────────────────────────────────────────

let deferredPrompt = null;
let installedNow = false;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

const runningAsApp = () =>
  window.matchMedia?.('(display-mode: standalone)').matches
  || window.navigator.standalone === true;

export const isStandalone = () => installedNow || runningAsApp();

const readInstalled = (pathname) => {
  try { return window.localStorage.getItem(installedKey(pathname)) === '1'; } catch { return false; }
};
const rememberInstalled = (pathname) => {
  try { window.localStorage.setItem(installedKey(pathname), '1'); } catch { /* private mode */ }
};

export const currentInstallMode = () => installMode({
  standalone: isStandalone(),
  hasPrompt: !!deferredPrompt,
  ios: isIosDevice(window.navigator.userAgent, window.navigator.maxTouchPoints),
  knownInstalled: readInstalled(window.location.pathname),
});

// For someone who removed the app: the browser offers to install again.
export const canPromptInstall = () => !!deferredPrompt;

export function subscribeInstall(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Opens the browser's install dialog. Resolves true when the user installs.
export async function promptInstall() {
  const ev = deferredPrompt;
  if (!ev) return false;
  deferredPrompt = null;
  ev.prompt();
  const { outcome } = await ev.userChoice;
  notify();
  return outcome === 'accepted';
}

// Points <link rel="manifest"> at the app for this page (staff or portal).
export function setManifestFor(pathname) {
  let link = document.querySelector('link[rel="manifest"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'manifest';
    document.head.appendChild(link);
  }
  const href = manifestForPath(pathname);
  if (link.getAttribute('href') !== href) {
    link.setAttribute('href', href);
    notify(); // staff ↔ portal: the other app may or may not be installed
  }
}

// Called once at start-up, before React renders: the browser's "can install"
// event may fire before any Install button is on screen.
export function startInstallSupport() {
  setManifestFor(window.location.pathname);
  // Opened as the app: remember it, so the browser tab says "already installed".
  if (runningAsApp()) rememberInstalled(window.location.pathname);
  // Chrome can also say whether this site's app is on the device.
  navigator.getInstalledRelatedApps?.()
    .then((apps) => {
      if (apps?.some((a) => a.platform === 'webapp')) { rememberInstalled(window.location.pathname); notify(); }
    })
    .catch(() => {});
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedNow = true;
    rememberInstalled(window.location.pathname);
    notify();
  });
  // Only in the built app: in `npm run dev` a service worker would get in the way.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
    });
  }
}
