import { amountInWords } from '@easy-books/shared';

// IRD invoice notice (7 Sep 2026): a tax invoice shows its total in words.
// Nepali numbering: thousand, lakh (1,00,000), crore (1,00,00,000), arab.
describe('amountInWords (lakh / crore)', () => {
  it('small amounts', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only');
    expect(amountInWords(1)).toBe('Rupees One Only');
    expect(amountInWords(15)).toBe('Rupees Fifteen Only');
    expect(amountInWords(99)).toBe('Rupees Ninety-Nine Only');
    expect(amountInWords(100)).toBe('Rupees One Hundred Only');
    expect(amountInWords(1130)).toBe('Rupees One Thousand One Hundred Thirty Only');
  });

  it('lakh, crore and arab', () => {
    expect(amountInWords(123456)).toBe('Rupees One Lakh Twenty-Three Thousand Four Hundred Fifty-Six Only');
    expect(amountInWords(10000000)).toBe('Rupees One Crore Only');
    expect(amountInWords(25_07_00_010)).toBe('Rupees Twenty-Five Crore Seven Lakh Ten Only');
    expect(amountInWords(1_23_45_67_890)).toBe('Rupees One Arab Twenty-Three Crore Forty-Five Lakh Sixty-Seven Thousand Eight Hundred Ninety Only');
  });

  it('paisa, rounded to two places; text numbers work', () => {
    expect(amountInWords(1130.5)).toBe('Rupees One Thousand One Hundred Thirty and Fifty Paisa Only');
    expect(amountInWords('0.07')).toBe('Rupees Zero and Seven Paisa Only');
    expect(amountInWords(9.999)).toBe('Rupees Ten Only');
  });

  it('a minus amount says Minus; nonsense gives an empty string', () => {
    expect(amountInWords(-500)).toBe('Minus Rupees Five Hundred Only');
    expect(amountInWords('abc')).toBe('');
    expect(amountInWords(Number.NaN)).toBe('');
  });
});
