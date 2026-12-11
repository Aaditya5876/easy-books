import { nepalDay, nepalToday } from '../core/utils/bills-due';

// The server clock is UTC. From midnight to 5:45 am in Nepal, UTC still says
// yesterday: opening stock, bank opening balances, cleared cheques, salary
// paid and bank guarantees entered then were booked on the wrong day.
describe('Today in Nepal', () => {
  it('00:30 in Kathmandu is already the new day', () => {
    const justAfterMidnight = new Date('2026-12-11T18:45:00Z'); // 00:30 NPT on 12 Dec
    expect(nepalToday(justAfterMidnight)).toBe('2026-12-12');
    expect(nepalDay(justAfterMidnight).toISOString()).toBe('2026-12-12T00:00:00.000Z');
  });
  it('late evening stays the same day', () => {
    const evening = new Date('2026-12-11T17:00:00Z'); // 22:45 NPT on 11 Dec
    expect(nepalDay(evening).toISOString()).toBe('2026-12-11T00:00:00.000Z');
  });
});
