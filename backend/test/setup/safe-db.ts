// The e2e suite TRUNCATEs every table. It may only run against a throwaway
// database named *_test on this machine. Another server (a CI database
// container) needs ALLOW_REMOTE_TEST_DB=yes, and a Neon database is refused
// whatever the flag says — that is where production lives.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function assertSafeTestDatabase(databaseUrl: string, env: Record<string, string | undefined> = process.env) {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('Refusing to run tests: TEST_DATABASE_URL is missing or not a valid URL');
  }
  const dbName = url.pathname.slice(1);
  if (!/_test$/.test(dbName)) throw new Error(`Refusing to run tests against non-test database "${dbName}"`);
  const host = url.hostname.toLowerCase();
  if (/neon\.tech$/.test(host)) throw new Error(`Refusing to run tests against a Neon database (${host}): the tests wipe every table`);
  if (!LOCAL_HOSTS.has(host) && env.ALLOW_REMOTE_TEST_DB !== 'yes') {
    throw new Error(`Refusing to run tests: the test database host "${host}" is not on this machine (set ALLOW_REMOTE_TEST_DB=yes only for a throwaway CI database)`);
  }
}
