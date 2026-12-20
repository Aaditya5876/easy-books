import { Injectable, CanActivate, ExecutionContext, ForbiddenException, BadRequestException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { NO_COMPANY_SCOPE_KEY } from '../decorators/no-company-scope.decorator';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { isCompanyAccessible } from '../../../core/modules/company-access';
import { NotificationServiceImpl } from '../../application/services/notification.service.impl';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { PLATFORM_ACCESS_KEY } from '../decorators/platform-access.decorator';
import { COMPANY_PARAM_KEY } from '../decorators/company-param.decorator';
import { ActiveSupportSession, activeSupportSession, isReadMethod, supportSessionRequired, supportViewOnly } from '../../../core/utils/support-session';

// Global, runs on every staff-authenticated request. Neither RolesGuard (only
// checks the user's global role string) nor ModuleAccessGuard (only checks
// plan entitlements) ever verify that the caller actually belongs to the
// companyId they're asking for — every controller just trusts whatever
// companyId the client sends in the query/body/params. That meant any
// authenticated staff user at Company A could read or write Company B's
// data by swapping the companyId parameter. This guard closes that hole at
// a single point instead of patching every controller individually.
//
// SUPER_ADMIN (GeoInfosys) is not a member of the client in any real sense:
// client data is private. Platform routes are open to them; every other
// company route needs an open support session for that company
// (core/utils/support-session.ts), and a VIEW session allows reads only.
@Injectable()
export class CompanyAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true; // portal routes etc. — scoped by PortalGuard's own token claims instead

    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if (!user) return true; // no staff session on this request — nothing for this guard to check

    // Check EVERY companyId the request carries, not just whichever one is
    // found first. A handler might read companyId from the body while this
    // guard only validated the query string (or vice versa) — picking one
    // source let a caller satisfy this guard with their own company while
    // the actual operation, reading a different source, targeted a victim
    // company. (E.g. POST /vendors?companyId=<own> with body
    // {"companyId":"<victim>"} — the create only ever reads the body value.)
    const companyIds = [...new Set(
      [req.query?.companyId, req.params?.companyId, req.body?.companyId]
        .filter((v): v is string => typeof v === 'string' && v.length > 0),
    )];
    if (user.role === 'SUPER_ADMIN') return this.superAdminMayEnter(context, req, companyIds);

    if (companyIds.length === 0) {
      const noCompanyScope = this.reflector.getAllAndOverride<boolean>(NO_COMPANY_SCOPE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (noCompanyScope) return true;
      // Deny by default: services filter with `where: { id, companyId }`, and
      // Prisma drops an undefined filter — a missing companyId would match
      // the record in any company.
      throw new BadRequestException('companyId is required');
    }

    for (const companyId of companyIds) {
      const [membership, company] = await Promise.all([
        this.prisma.userCompany.findFirst({ where: { userId: user.sub, companyId }, select: { id: true } }),
        this.prisma.company.findUnique({ where: { id: companyId }, select: { isActive: true, subscriptionExpiresAt: true } }),
      ]);
      if (!membership) {
        throw new ForbiddenException('You do not have access to this company');
      }
      // isActive/subscriptionExpiresAt are a real access gate here (unlike the
      // nightly-automation-only read isActive gets elsewhere) — a deactivated
      // or expired company is fully locked out of every companyId-scoped route
      // this guard covers, checked live so expiry takes effect to the second
      // rather than waiting for a nightly job. The company-by-:id routes
      // (company.controller.ts) never pass a "companyId"-named param, so
      // they're untouched by this — an ADMIN can still view/reactivate their
      // own deactivated company from Settings.
      if (company && !isCompanyAccessible(company)) {
        // Fire-and-forget, not awaited — the block itself must not wait on
        // it. Manual deactivation already notifies synchronously from
        // CompanyServiceImpl.setActive(), which also sets
        // accessBlockedNotifiedAt up front — so this only actually fires the
        // first time a subscription lapses passively (nothing else triggers
        // that moment), and never twice for the same lapse.
        this.notifyAccessSuspendedOnce(companyId).catch(() => {});
        const message = !company.isActive
          ? 'This company has been deactivated. Contact GeoInfosys to reactivate it.'
          : 'This company\'s subscription has expired. Contact GeoInfosys to renew it.';
        throw new ForbiddenException(message);
      }
    }
    return true;
  }

  private async superAdminMayEnter(context: ExecutionContext, req: any, companyIds: string[]): Promise<boolean> {
    const handlers = [context.getHandler(), context.getClass()];
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, handlers);
    if (roles?.includes('SUPER_ADMIN') || this.reflector.getAllAndOverride<boolean>(PLATFORM_ACCESS_KEY, handlers)) return true;

    const param = this.reflector.getAllAndOverride<string>(COMPANY_PARAM_KEY, handlers);
    const fromParam = param ? req.params?.[param] : undefined;
    const targets = [...new Set([...companyIds, ...(typeof fromParam === 'string' && fromParam ? [fromParam] : [])])];
    if (targets.length === 0) {
      // Their own things (profile, notifications, own company links) only.
      if (this.reflector.getAllAndOverride<boolean>(NO_COMPANY_SCOPE_KEY, handlers)) return true;
      throw new BadRequestException('companyId is required');
    }
    let session: ActiveSupportSession | null = null;
    for (const companyId of targets) {
      session = await activeSupportSession(this.prisma, req.user.sub, companyId);
      if (!session) throw supportSessionRequired();
      if (session.level !== 'FULL' && !isReadMethod(req.method)) throw supportViewOnly();
    }
    // Read by AuditLogInterceptor: every request in a session is recorded.
    req.supportSession = session;
    return true;
  }

  // Atomic claim-and-notify: the conditional updateMany only matches (and
  // returns count 1) for whichever concurrent request gets there first, so
  // even a burst of simultaneous blocked requests only ever sends one
  // ACCESS_SUSPENDED notification per lapse.
  private async notifyAccessSuspendedOnce(companyId: string): Promise<void> {
    const claimed = await this.prisma.company.updateMany({
      where: { id: companyId, accessBlockedNotifiedAt: null },
      data: { accessBlockedNotifiedAt: new Date() },
    });
    if (claimed.count === 0) return;
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true, lastRenewalRequestedAt: true } });
    // Every non-SUPER_ADMIN role at the company is equally locked out by
    // this guard (only SUPER_ADMIN bypasses it above) — everyone actually
    // affected hears about it, not just the ADMIN. No `link` here on
    // purpose — TEACHER has no /settings route at all (App.jsx's
    // schoolRoutes only gives them an explicit allowlist), so it would 404
    // them, and there's nothing role-specific to send anyone to anyway.
    await Promise.all([
      this.notifications.notifyRole(companyId, ['ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER'], {
        type: 'ACCESS_SUSPENDED',
        title: 'Temporarily paused',
          message: company?.lastRenewalRequestedAt
            ? `${company.name}'s subscription has expired. Your data is safe and untouched. Thank you for your patience. Your renewal request is in progress.`
            : `${company?.name ?? 'Your company'}'s subscription has expired. Your data is safe and untouched. Please request a new subscription.`,
      }),
      this.notifications.notifySuperAdmins(companyId, {
        type: 'ACCESS_SUSPENDED',
        title: 'Subscription expired',
        message: `${company?.name ?? 'A company'} has expired and is now locked out until renewed.`,
        link: '/settings',
        referenceType: 'COMPANY',
        referenceId: companyId,
      }),
    ]);
  }
}
