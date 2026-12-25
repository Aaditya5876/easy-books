// A total in words for tax invoices (IRD invoice notice, 7 Sep 2026), in the
// Nepali numbering: thousand, lakh (1,00,000), crore (1,00,00,000), arab
// (1,00,00,00,000). "Rupees … and … Paisa Only".

const ONES = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ');
}

// Whole rupees (any size up to ~10^15) in words, without "Rupees".
function wholeInWords(n: number): string {
  if (n === 0) return ONES[0];
  const parts: string[] = [];
  const scales: [number, string][] = [[1e9, 'Arab'], [1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']];
  let rest = n;
  for (const [size, name] of scales) {
    const count = Math.floor(rest / size);
    if (count) {
      // Above 99 arab the count itself is read in the same system.
      parts.push(`${size === 1e9 && count >= 100 ? wholeInWords(count) : belowHundred(count)} ${name}`);
      rest -= count * size;
    }
  }
  if (rest) parts.push(belowThousand(rest));
  return parts.join(' ');
}

export function amountInWords(amount: number | string | null | undefined): string {
  const n = Number(amount);
  if (amount === null || amount === undefined || amount === '' || !Number.isFinite(n)) return '';
  const paisaTotal = Math.round(Math.abs(n) * 100);
  const rupees = Math.floor(paisaTotal / 100);
  const paisa = paisaTotal % 100;
  const words = `Rupees ${wholeInWords(rupees)}${paisa ? ` and ${belowHundred(paisa)} Paisa` : ''} Only`;
  return n < 0 && paisaTotal > 0 ? `Minus ${words}` : words;
}
