import { adToBs, bsToAd } from '@easy-books/shared';

// Report periods in Nepal's calendar: fiscal years (Shrawan 1 – Ashadh end)
// and BS months, as AD dates 'YYYY-MM-DD' for the server.

// bsToAd gives local midnight: read the local calendar day.
export function bsDayToAd(bs) {
  const d = bsToAd(bs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const dayBefore = (ad) => {
  const d = new Date(`${ad}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

export const todayAd = () => new Date().toLocaleDateString('en-CA');
export const todayBs = () => adToBs(new Date(`${todayAd()}T00:00:00Z`));

// "2083-84" — the fiscal year a BS date falls in (Shrawan = month 4 starts it).
export function fiscalYearOfBs(bs) {
  const [y, m] = bs.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

export function fiscalYearPeriod(label) {
  const start = Number(label.split('-')[0]);
  return { from: bsDayToAd(`${start}-04-01`), to: dayBefore(bsDayToAd(`${start + 1}-04-01`)) };
}

export function monthPeriod(month) {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from: bsDayToAd(`${month}-01`), to: dayBefore(bsDayToAd(next)) };
}

export function previousFiscalYear(label) {
  const start = Number(label.split('-')[0]) - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

// This fiscal year and the three before it.
export function fiscalYearOptions() {
  const current = fiscalYearOfBs(todayBs());
  const out = [current];
  for (let i = 0; i < 3; i++) out.push(previousFiscalYear(out[out.length - 1]));
  return out;
}

const BS_MONTHS = ['Baishakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'];
export const bsMonthName = (month) => `${BS_MONTHS[Number(month.split('-')[1]) - 1]} ${month.split('-')[0]}`;

// The months of a fiscal year (Shrawan → Ashadh), up to this month.
export function monthsOfFiscalYear(label) {
  const start = Number(label.split('-')[0]);
  const current = todayBs().slice(0, 7);
  const out = [];
  for (let i = 0; i < 12; i++) {
    const m = ((3 + i) % 12) + 1;
    const y = m >= 4 ? start : start + 1;
    const month = `${y}-${String(m).padStart(2, '0')}`;
    if (month > current) break;
    out.push(month);
  }
  return out;
}

// Four-monthly (chaumasik) VAT filing — VAT Act s.19, as allowed by the
// Finance Act 2083: Shrawan–Kartik, Mangsir–Falgun, Chaitra–Ashadh.
// Key: '<fiscal year>-<1|2|3>'.
const FOUR_MONTH_STARTS = [4, 8, 12];

export function fourMonthPeriodOf(bs) {
  const m = Number(bs.split('-')[1]);
  const n = m >= 4 && m <= 7 ? 1 : m >= 8 && m <= 11 ? 2 : 3;
  return `${fiscalYearOfBs(bs)}-${n}`;
}

// The fiscal year's periods that have started, oldest first.
export function fourMonthPeriods(label) {
  const start = Number(label.split('-')[0]);
  const current = todayBs().slice(0, 7);
  const out = [];
  FOUR_MONTH_STARTS.forEach((m, i) => {
    const first = `${start}-${String(m).padStart(2, '0')}`;
    if (first > current) return;
    const nextStart = i < 2 ? `${start}-${String(FOUR_MONTH_STARTS[i + 1]).padStart(2, '0')}-01` : `${start + 1}-04-01`;
    const lastMonth = ((m + 2) % 12) + 1;
    out.push({
      key: `${label}-${i + 1}`,
      from: bsDayToAd(`${first}-01`),
      to: dayBefore(bsDayToAd(nextStart)),
      months: [BS_MONTHS[m - 1], BS_MONTHS[lastMonth - 1]],
    });
  });
  return out;
}

// A period's dates never run past today.
export const capToToday = (p) => ({ from: p.from, to: p.to > todayAd() ? todayAd() : p.to });
