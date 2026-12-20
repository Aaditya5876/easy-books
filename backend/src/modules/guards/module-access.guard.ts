import { Injectable, CanActivate, ExecutionContext, ForbiddenException, BadRequestException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { REQUIRES_MODULE_KEY } from '../decorators/requires-module.decorator';
import { ModuleKey } from '../../../core/modules/module-keys';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { effectiveModules, hasModule } from '@easy-books/shared';
import { planRefusal } from '../../../core/utils/plan-features';

// Enforces per-company module licensing for routes tagged with @RequiresModule().
// Routes without the decorator are unaffected. A company's modules are its
// plan tier's plus any extras (enabledModules); a company with no plan and no
// extras is treated as unrestricted (legacy/full-access).
@Injectable()
export class ModuleAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredMeta = this.reflector.getAllAndOverride<ModuleKey | ModuleKey[]>(REQUIRES_MODULE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredMeta) return true;
    const requiredKeys = Array.isArray(requiredMeta) ? requiredMeta : [requiredMeta];

    const req = context.switchToHttp().getRequest();
    // Check EVERY companyId the request carries (see CompanyAccessGuard for
    // why picking just one source is unsafe) — a handler might enforce the
    // module against a different companyId than whichever one this check
    // used to validate, letting a caller with an entitled company satisfy
    // this guard while the actual operation targeted an unentitled one.
    const companyIds = [...new Set(
      [req.query?.companyId, req.params?.companyId, req.body?.companyId]
        .filter((v): v is string => typeof v === 'string' && v.length > 0),
    )];
    // Fail closed — an omitted companyId must never silently skip a licensing
    // check (it previously did, letting any request without the field bypass
    // module entitlements entirely).
    if (companyIds.length === 0) throw new BadRequestException('companyId is required');

    for (const companyId of companyIds) {
      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
        select: { enabledModules: true, businessType: true, planTier: true },
      });
      if (!company) continue;
      // The plan tier's features plus any extras GeoInfosys switched on
      // (shared/plan-modules.ts). No plan and no extras = unrestricted.
      const modules = effectiveModules(company);
      const hasExplicitFinanceChild = (modules ?? []).some(module => module.startsWith('FINANCE_'));
      for (const required of requiredKeys) {
        const legacySchoolFees = required === 'FINANCE_FEES'
          && company.businessType === 'SCHOOL'
          && !hasExplicitFinanceChild;
        if (!hasModule(modules, required) && !legacySchoolFees) {
          if (required.startsWith('FEATURE_')) throw planRefusal(required);
          throw new ForbiddenException(`Your plan does not include the ${required} module`);
        }
      }
    }
    return true;
  }
}
