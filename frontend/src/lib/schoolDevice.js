// The staff login page is the same for every client, and it shows before anyone
// signs in, so it can't know whether the visitor is from a school. Instead the
// device remembers: once a school user has signed in here, the login page shows
// "Sign in to the Portal" (for parents and students). Business clients never
// see it. It is never unset, so a shared school computer keeps the link.
import { tourMode } from './tour';

export const SCHOOL_DEVICE_KEY = 'onebook.schoolDevice';

const browserStorage = () => {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
};

export function rememberSchoolDevice(user, storage = browserStorage()) {
  if (!user || tourMode(user) !== 'school') return;
  try { storage?.setItem(SCHOOL_DEVICE_KEY, '1'); } catch { /* storage blocked */ }
}

export function isSchoolDevice(storage = browserStorage()) {
  try { return storage?.getItem(SCHOOL_DEVICE_KEY) === '1'; } catch { return false; }
}
