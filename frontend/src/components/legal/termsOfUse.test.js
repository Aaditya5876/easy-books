import { describe, it, expect } from 'vitest';
import { TERMS_SECTIONS, TERMS_INTRO, TERMS_EFFECTIVE } from './termsOfUse';

const clauseNumber = (x) => x.match(/^(\d+(?:\.\d+)+) /)?.[1];

describe('Terms and Conditions content', () => {
  it('has all 54 sections, numbered in order', () => {
    expect(TERMS_SECTIONS.map((s) => s.n)).toEqual(Array.from({ length: 54 }, (_, i) => i + 1));
    expect(TERMS_EFFECTIVE).toBe('May 11, 2026');
    expect(TERMS_INTRO).toHaveLength(1);
  });

  it('every block is a known type with text', () => {
    for (const s of TERMS_SECTIONS) {
      expect(s.title.trim()).not.toBe('');
      expect(s.blocks.length).toBeGreaterThan(0);
      for (const b of s.blocks) {
        expect(['h', 'p', 'ul', 'contact']).toContain(b.t);
        if (b.t === 'ul') expect(b.items.every((x) => x.trim().length > 0)).toBe(true);
        else if (b.t === 'contact') expect(b.rows.every(([k, v]) => k && v)).toBe(true);
        else expect(b.x.trim()).not.toBe('');
      }
    }
  });

  it('clause numbers belong to their section and never repeat', () => {
    const seen = new Set();
    for (const s of TERMS_SECTIONS) {
      for (const b of s.blocks) {
        const num = b.x && clauseNumber(b.x);
        if (!num) continue;
        expect(num.split('.')[0]).toBe(String(s.n));
        expect(seen.has(num)).toBe(false);
        seen.add(num);
      }
    }
    expect(seen.has('5.7')).toBe(true);
  });

  it('keeps no PDF artefacts (bullets, double dashes, broken spacing)', () => {
    const text = JSON.stringify(TERMS_SECTIONS);
    expect(text).not.toMatch(/\u2022|--|\s{2,}/);
  });
});
