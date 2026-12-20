import { describe, it, expect, vi } from 'vitest';
import { loadWithReload, reloadOnceForNewVersion } from './lazyPage';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};

describe('pages that fail to load after a deploy', () => {
  it('loads normally and clears the reload flag', async () => {
    const storage = memoryStorage();
    storage.setItem('onebook.chunk-reload', '1');
    const mod = await loadWithReload(() => Promise.resolve({ default: 'Page' }), storage, vi.fn());
    expect(mod.default).toBe('Page');
    expect(storage.getItem('onebook.chunk-reload')).toBeNull();
  });

  it('reloads once when the file is missing', async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    const pending = loadWithReload(() => Promise.reject(new Error('Failed to fetch dynamically imported module')), storage, reload);
    await new Promise((r) => setTimeout(r, 0));
    expect(reload).toHaveBeenCalledTimes(1);
    let settled = false;
    pending.then(() => { settled = true; }, () => { settled = true; });
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false); // keeps the loader showing until the reload
  });

  it('does not loop: a second failure shows the error', async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    expect(reloadOnceForNewVersion(storage, reload)).toBe(true);
    await expect(loadWithReload(() => Promise.reject(new Error('gone')), storage, reload)).rejects.toThrow('gone');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
