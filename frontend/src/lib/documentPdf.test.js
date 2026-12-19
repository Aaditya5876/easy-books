import { describe, it, expect } from 'vitest';
import { pageSlices, pdfBytes } from './documentPdf';

describe('pageSlices: cutting the printed page image into A4 pages', () => {
  it('one page when it fits', () => {
    expect(pageSlices(800, 1000)).toEqual([{ y: 0, h: 800 }]);
  });
  it('several pages, the last one shorter', () => {
    expect(pageSlices(2500, 1000)).toEqual([{ y: 0, h: 1000 }, { y: 1000, h: 1000 }, { y: 2000, h: 500 }]);
  });
  it('a sliver under 2px is not its own page', () => {
    expect(pageSlices(2001, 1000)).toEqual([{ y: 0, h: 1000 }, { y: 1000, h: 1001 }]);
  });
  it('nothing to cut gives one empty-safe page', () => {
    expect(pageSlices(0, 1000)).toEqual([{ y: 0, h: 1 }]);
  });
});

describe('pageSlices with row breaks and margins', () => {
  it('ends a page at the last row edge that fits, never inside a row', () => {
    // rows end at 300, 600, 900, 1200, 1500; a page holds 1000
    const breaks = [300, 600, 900, 1200, 1500];
    expect(pageSlices(1500, 1000, { breaks })).toEqual([{ y: 0, h: 900 }, { y: 900, h: 600 }]);
  });
  it('the first page can hold a different height (no top margin on page 1)', () => {
    const breaks = [300, 600, 900, 1200, 1500];
    expect(pageSlices(1500, 800, { breaks, firstPx: 950 })).toEqual([{ y: 0, h: 900 }, { y: 900, h: 600 }]);
    expect(pageSlices(1500, 500, { breaks, firstPx: 650 })).toEqual([{ y: 0, h: 600 }, { y: 600, h: 300 }, { y: 900, h: 300 }, { y: 1200, h: 300 }]);
  });
  it('a row taller than a page is cut where the page ends', () => {
    expect(pageSlices(2500, 1000, { breaks: [100, 2500] })).toEqual([{ y: 0, h: 1000 }, { y: 1000, h: 1000 }, { y: 2000, h: 500 }]);
  });
  it('ignores a break at the very top of the page', () => {
    expect(pageSlices(1800, 1000, { breaks: [900, 900, 1800] })).toEqual([{ y: 0, h: 900 }, { y: 900, h: 900 }]);
  });
});

describe('pdfBytes: size of a base64 PDF', () => {
  it('counts the decoded bytes', () => {
    expect(pdfBytes(btoa('%PDF-1'))).toBe(6);
    expect(pdfBytes(btoa('%PDF-'))).toBe(5);
    expect(pdfBytes('')).toBe(0);
  });
});
