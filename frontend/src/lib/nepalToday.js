// Today's date in Nepal (YYYY-MM-DD). new Date().toISOString() is UTC, which
// from midnight to 5:45 am Nepal time is still yesterday — forms opened then
// defaulted to the wrong date.
export const nepalToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(now);
