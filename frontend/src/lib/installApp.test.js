import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { PNG_SIZE, installMode, installedKey, isIosDevice, manifestForPath } from './installApp';

const pub = (f) => path.resolve(__dirname, '../../public', f);
const readJson = (f) => JSON.parse(fs.readFileSync(pub(f), 'utf8'));
// Width and height of a PNG, from its header.
const pngSize = (f) => { const b = fs.readFileSync(pub(f)); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };

describe('which app a page installs', () => {
  it('portal pages install the portal app, every other page the staff app', () => {
    expect(manifestForPath('/portal')).toBe('/portal.webmanifest');
    expect(manifestForPath('/portal/login')).toBe('/portal.webmanifest');
    expect(manifestForPath('/portal/fees')).toBe('/portal.webmanifest');
    expect(manifestForPath('/')).toBe('/manifest.webmanifest');
    expect(manifestForPath('/login')).toBe('/manifest.webmanifest');
    expect(manifestForPath('/sales')).toBe('/manifest.webmanifest');
    expect(manifestForPath('/portalish')).toBe('/manifest.webmanifest');
    expect(manifestForPath('')).toBe('/manifest.webmanifest');
  });
});

describe('what the Install button does', () => {
  it('is hidden once OneBook runs as an installed app', () => {
    expect(installMode({ standalone: true, hasPrompt: true, ios: false })).toBe('installed');
    expect(installMode({ standalone: true, hasPrompt: false, ios: true })).toBe('installed');
  });
  it("uses the browser's install dialog when it offers one", () => {
    expect(installMode({ standalone: false, hasPrompt: true, ios: false })).toBe('prompt');
  });
  it('shows the Add to Home Screen steps on an iPhone or iPad', () => {
    expect(installMode({ standalone: false, hasPrompt: false, ios: true })).toBe('ios');
  });
  it('is hidden where the browser cannot install', () => {
    expect(installMode({ standalone: false, hasPrompt: false, ios: false })).toBe('none');
  });
  it('says "already installed" in the browser once this device has the app', () => {
    expect(installMode({ standalone: false, hasPrompt: false, ios: false, knownInstalled: true })).toBe('already');
    // Even if the browser offers to install again, it must not make a second copy.
    expect(installMode({ standalone: false, hasPrompt: true, ios: false, knownInstalled: true })).toBe('already');
    expect(installMode({ standalone: false, hasPrompt: false, ios: true, knownInstalled: true })).toBe('already');
  });
  it('inside the app it stays hidden', () => {
    expect(installMode({ standalone: true, hasPrompt: false, ios: false, knownInstalled: true })).toBe('installed');
  });
});

describe('remembering the install on this device', () => {
  it('staff and portal are remembered separately', () => {
    expect(installedKey('/login')).toBe(installedKey('/sales'));
    expect(installedKey('/portal/login')).toBe(installedKey('/portal'));
    expect(installedKey('/login')).not.toBe(installedKey('/portal/login'));
  });
});

describe('iPhone / iPad detection', () => {
  it('knows iOS devices, including an iPad that reports itself as a Mac', () => {
    expect(isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 5)).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 5)).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false);
    expect(isIosDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0)).toBe(false);
    expect(isIosDevice('Mozilla/5.0 (Linux; Android 14)', 5)).toBe(false);
  });
});

describe('app details files', () => {
  for (const [file, start, scope] of [['manifest.webmanifest', '/', '/'], ['portal.webmanifest', '/portal', '/portal']]) {
    it(`${file} opens in its own window at ${start}`, () => {
      const m = readJson(file);
      expect(m.id).toBe(start);
      expect(m.start_url).toBe(start);
      expect(m.scope).toBe(scope);
      expect(m.display).toBe('standalone');
      expect(m.name).toMatch(/^OneBook/);
      expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    });
    it(`${file} has 192 and 512 icons, normal and maskable, that exist at their stated size`, () => {
      const m = readJson(file);
      for (const purpose of ['any', 'maskable']) {
        for (const size of ['192x192', '512x512']) {
          const icon = m.icons.find((i) => i.purpose === purpose && i.sizes === size);
          expect(icon, `${purpose} ${size}`).toBeTruthy();
          expect(pngSize(icon.src.slice(1))).toBe(size);
        }
      }
    });
  }

  it('staff shortcuts go to pages inside the app', () => {
    for (const s of readJson('manifest.webmanifest').shortcuts) expect(s.url).toMatch(/^\//);
  });

  it('the iPhone icon is 180 × 180', () => {
    expect(pngSize('icons/apple-touch-icon.png')).toBe(`${PNG_SIZE.appleTouch}x${PNG_SIZE.appleTouch}`);
  });

  it('the offline page exists and says what to do, in English and Nepali', () => {
    const html = fs.readFileSync(pub('offline.html'), 'utf8');
    expect(html).toContain('No internet connection');
    expect(html).toContain('इन्टरनेट');
    expect(html).toMatch(/href="\/"/);
  });
});

describe('service worker', () => {
  const sw = fs.readFileSync(pub('sw.js'), 'utf8');
  it('answers page loads only and never stores API data', () => {
    expect(sw).toContain("request.mode !== 'navigate'");
    expect(sw).toContain('url.origin !== self.location.origin');
    expect(sw).not.toMatch(/\/api\//);
    expect(sw).not.toMatch(/cache\.put/);
  });
});

describe('install texts', () => {
  it('are all translated to Nepali', () => {
    const ne = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../locales/ne.json'), 'utf8'));
    const src = fs.readFileSync(path.resolve(__dirname, '../components/shared/InstallAppButton.jsx'), 'utf8');
    const keys = [...src.matchAll(/t\('install\.([a-zA-Z0-9]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(5);
    for (const k of keys) expect(typeof ne.install?.[k], k).toBe('string');
  });
});
