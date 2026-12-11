import { ForbiddenException } from '@nestjs/common';
import { effectiveModules, hasModule } from '@easy-books/shared';
import { PrismaService } from '../db/psql/prisma.client';

type CompanyReader = Pick<PrismaService, 'company'>;

// For features reached from an ungated route (e.g. "create a Workflow job with
// this bill"): the same plan rule ModuleAccessGuard applies to whole routes.
export async function assertPlanModule(prisma: CompanyReader, companyId: string, key: string, what: string) {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { enabledModules: true, businessType: true, planTier: true } });
  if (company && !hasModule(effectiveModules(company), key)) {
    throw new ForbiddenException(`${what} isn't included in your plan — upgrade to use it.`);
  }
}
