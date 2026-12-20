import { assertSafeTestDatabase } from '../setup/safe-db';

// The e2e suite wipes every table: it must only ever touch a throwaway
// database on this machine — never Neon or any other server.
describe('test database guard', () => {
  const ok = (url: string, env: Record<string, string | undefined> = {}) => () => assertSafeTestDatabase(url, env);

  it('allows a *_test database on this machine', () => {
    expect(ok('postgresql://u:p@localhost:5433/easybooks_test')).not.toThrow();
    expect(ok('postgresql://u:p@127.0.0.1:5432/easybooks_test')).not.toThrow();
    expect(ok('postgresql://u:p@[::1]:5432/easybooks_test')).not.toThrow();
  });

  it('refuses a database not named *_test', () => {
    expect(ok('postgresql://u:p@localhost:5433/easybooks')).toThrow(/non-test database/);
  });

  it('refuses any other server, even if named *_test (e.g. Neon)', () => {
    expect(ok('postgresql://u:p@ep-cool-123.ap-southeast-1.aws.neon.tech/easybooks_test?sslmode=require')).toThrow(/Neon/);
    expect(ok('postgresql://u:p@192.168.1.20:5432/easybooks_test')).toThrow(/not on this machine/);
  });

  it('allows another server only when deliberately opted in (e.g. a CI database container)', () => {
    expect(ok('postgresql://u:p@postgres:5432/easybooks_test', { ALLOW_REMOTE_TEST_DB: 'yes' })).not.toThrow();
    // …but never production, whatever the flag says.
    expect(ok('postgresql://u:p@ep-cool-123.aws.neon.tech/easybooks_test', { ALLOW_REMOTE_TEST_DB: 'yes' })).toThrow(/Neon/);
  });

  it('refuses a missing or broken url', () => {
    expect(ok('')).toThrow();
    expect(ok('not a url')).toThrow();
  });
});
