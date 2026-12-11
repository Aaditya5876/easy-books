// Run once per environment after deploying the fee-receipt bank fix:
//   npm run backfill:fee-banks --workspace=backend
// Uses DATABASE_URL from backend/.env.
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { prismaPgAdapter } from '../core/db/psql/prisma.client';
import { moveFeeReceiptsToBanks } from '../core/maintenance/move-fee-receipts-to-banks';

async function main() {
  const prisma = new PrismaClient({ adapter: prismaPgAdapter() });
  try {
    const { moved, lockedYear } = await moveFeeReceiptsToBanks(prisma);
    console.log(`Moved ${moved} fee receipt entr${moved === 1 ? 'y' : 'ies'} to their bank / wallet.`);
    if (lockedYear) console.log(`${lockedYear} entr${lockedYear === 1 ? 'y is' : 'ies are'} in a closed fiscal year and were left as they are.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
