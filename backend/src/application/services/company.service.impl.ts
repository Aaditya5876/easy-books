import { productLineFor, printDesignOf, PrintDesignSchema } from '@easy-books/shared';
import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { MODULE_KEYS, ModuleKey } from '../../../core/modules/module-keys';
import { defaultUnitsFor, normalizeUnits, normalizeItemFields, BILLING_PERIOD_LABELS, PLAN_TIER_LABELS, trialDaysGivenUp, type BillingPeriod, type PlanTier } from '@easy-books/shared';
import { confirmPassword } from '../../../core/utils/password-confirm';
import { trialPlanFields } from '../../../core/utils/plan-limits';
import { nepalToday } from '../../../core/utils/bills-due';
import { NotificationServiceImpl } from './notification.service.impl';

// Every role a company can have besides SUPER_ADMIN (who never belongs to a
// client company as a member) — CompanyAccessGuard locks all of them out
// identically, so an access-change notification goes to all of them too.
const COMPANY_ROLES = ['ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER'];

@Injectable()
export class CompanyServiceImpl {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  async findAll(userId: string) {
    const userCompanies = await this.prisma.userCompany.findMany({
      where: { userId },
      include: { company: true },
      orderBy: [{ isDefault: 'desc' }, { company: { createdAt: 'desc' } }],
    });
    return userCompanies.map(uc => ({ ...uc.company, isDefault: uc.isDefault }));
  }

  async getUserCompanies(userId: string) {
    const userCompanies = await this.prisma.userCompany.findMany({
      where: { userId },
      include: { company: true },
      orderBy: [{ isDefault: 'desc' }, { company: { createdAt: 'desc' } }],
    });
    return userCompanies.map(uc => ({ ...uc.company, isDefault: uc.isDefault, userCompanyId: uc.id }));
  }

  async getDefaultCompany(userId: string) {
    const defaultUC = await this.prisma.userCompany.findFirst({
      where: { userId, isDefault: true },
      include: { company: true },
    });
    return defaultUC?.company || null;
  }

  // These routes are keyed on ":id" (the company itself), not a "companyId"
  // query/body param, so the global CompanyAccessGuard never sees them and
  // can't verify membership — every method below that touches a specific
  // company by id must check it here instead.
  private async assertMembership(companyId: string, userId: string, role: string) {
    if (role === 'SUPER_ADMIN') return;
    const membership = await this.prisma.userCompany.findFirst({ where: { userId, companyId } });
    if (!membership) throw new ForbiddenException('You do not have access to this company');
  }

  async findOne(id: string, userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    const company = await this.prisma.company.findFirst({
      where: { id },
      include: { payrollSettings: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    return company;
  }

  // Self-serve creation (the Settings "Add Company" button) is capped by
  // User.maxCompanies — each company beyond that is a separate sale, raised
  // by a GeoInfosys SUPER_ADMIN via updateMaxCompanies(). The SUPER_ADMIN-only
  // provisionClient() sales-onboarding path does not go through here, so it's
  // never blocked by a customer's own limit.
  async create(data: any, userId?: string) {
    if (userId) {
      const [user, existingCount] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: userId }, select: { maxCompanies: true } }),
        this.prisma.userCompany.count({ where: { userId } }),
      ]);
      if (user && existingCount >= user.maxCompanies) {
        throw new ForbiddenException(
          `Your plan allows ${user.maxCompanies} compan${user.maxCompanies === 1 ? 'y' : 'ies'}. Contact GeoInfosys to add another.`,
        );
      }
    }

    // Plan fields are GeoInfosys-owned; a new company always starts on the free trial.
    const rest: any = Object.fromEntries(Object.entries(data ?? {}).filter(([k]) => !CompanyServiceImpl.PLAN_FIELDS.includes(k)));
    assertCompanyDetails(rest);
    const company = await this.prisma.company.create({
      data: {
        ...rest,
        units: rest?.units?.length ? normalizeUnits(rest.units) : defaultUnitsFor(rest?.businessType),
        ...trialPlanFields(rest?.businessType),
      },
    });
    if (userId) {
      const existingDefault = await this.prisma.userCompany.findFirst({
        where: { userId, isDefault: true },
      });
      await this.prisma.userCompany.create({
        data: {
          userId,
          companyId: company.id,
          isDefault: !existingDefault,
        },
      });
    }
    return company;
  }

  // ── Units ─────────────────────────────────────────────────────────────────
  // Stored list, or the business type's defaults for companies that never
  // set one (everything created before units existed).
  async getUnits(id: string, userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    const company = await this.prisma.company.findUnique({ where: { id }, select: { units: true, businessType: true } });
    if (!company) throw new NotFoundException('Company not found');
    const custom = company.units.length > 0;
    return { units: custom ? company.units : defaultUnitsFor(company.businessType), isDefault: !custom };
  }

  async setUnits(id: string, units: string[], userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    const clean = normalizeUnits(units);
    if (clean.length === 0) throw new BadRequestException('Keep at least one unit');
    const company = await this.prisma.company.update({ where: { id }, data: { units: clean }, select: { units: true } });
    return { units: company.units, isDefault: false };
  }

  // ── Print design (Templates page) ─────────────────────────────────────
  async getPrintDesign(id: string, userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    const company = await this.prisma.company.findUnique({ where: { id }, select: { printDesign: true } });
    if (!company) throw new NotFoundException('Company not found');
    return printDesignOf(company.printDesign);
  }

  async setPrintDesign(id: string, body: unknown, userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    const parsed = PrintDesignSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const company = await this.prisma.company.update({ where: { id }, data: { printDesign: parsed.data }, select: { printDesign: true } });
    return printDesignOf(company.printDesign);
  }

  // ── Custom item fields ──────────────────────────────────────────────────
  async getItemFields(id: string, userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    const company = await this.prisma.company.findUnique({ where: { id }, select: { itemFields: true } });
    if (!company) throw new NotFoundException('Company not found');
    return { fields: Array.isArray(company.itemFields) ? company.itemFields : [] };
  }

  // Removing a field hides it; values already saved on items are kept.
  async setItemFields(id: string, fields: Parameters<typeof normalizeItemFields>[0], userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    const clean = normalizeItemFields(fields);
    await this.prisma.company.update({ where: { id }, data: { itemFields: clean as any } });
    return { fields: clean };
  }

  private static readonly PLAN_FIELDS = [
    'productLine', 'planTier', 'planStatus', 'subscriptionStartedAt', 'trialEndsAt', 'subscriptionExpiresAt', 'expiryReminderDays',
  ];

  private static readonly EDITABLE_FIELDS = [
    'name', 'abbreviation', 'address', 'phone', 'email', 'panVat', 'registrationNumber', 'logoUrl',
    // The fiscal year is Nepal's (Shrawan–Asar) everywhere, and the business
    // type picks the product and its price list: neither is the admin's to edit.
    'currency', 'defaultUnitType', 'isVatRegistered', 'vatSubmissionFreq', 'irdBillingApprovalNumber', 'irdBillingApprovalDate',
    'autoFeeBilling', 'autoInvoiceRelease', 'autoPayroll', 'autoReconciliation', 'autoLibraryReminders', 'autoPaymentProofReminders',
  ];

  async update(id: string, data: any, userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    const company = await this.prisma.company.findFirst({ where: { id } });
    if (!company) throw new NotFoundException('Company not found');
    // Whitelist: only what a company's own ADMIN may edit. Package
    // (enabledModules), suspension/subscription fields and document sequences
    // are GeoInfosys- or system-owned and set elsewhere; anything else the
    // edit dialog sends (relations, counts, ids) is ignored.
    const updateData: Record<string, unknown> = Object.fromEntries(
      Object.entries(data ?? {}).filter(([k, v]) => CompanyServiceImpl.EDITABLE_FIELDS.includes(k) && v !== undefined),
    );
    // GeoInfosys can move a client to another product (business type).
    if (role === 'SUPER_ADMIN' && data?.businessType !== undefined) {
      const type = String(data.businessType ?? '').trim();
      if (!type) throw new BadRequestException('Business type is required');
      updateData.businessType = type;
      updateData.productLine = productLineFor(type);
    }
    assertCompanyDetails(updateData);
    return this.prisma.company.update({ where: { id }, data: updateData });
  }

  // SUPER_ADMIN-only (enforced by @Roles('SUPER_ADMIN') on the controller
  // route) — sets which package (Base/Standard/Premium) a company is on.
  async updatePackage(id: string, enabledModules: string[]) {
    const company = await this.prisma.company.findFirst({ where: { id } });
    if (!company) throw new NotFoundException('Company not found');

    const invalid = enabledModules.filter((m) => !MODULE_KEYS.includes(m as ModuleKey));
    if (invalid.length > 0) throw new BadRequestException(`Unknown module key(s): ${invalid.join(', ')}`);

    return this.prisma.company.update({ where: { id }, data: { enabledModules } });
  }

  // SUPER_ADMIN-only (enforced by @Roles('SUPER_ADMIN') on the controller
  // route) — suspends/restores a client company. AuthServiceImpl.login()
  // blocks sign-in once every company a user belongs to is inactive. Notifies
  // the company's ADMIN(s) synchronously either way — unlike the passive
  // subscription-expiry lapse (nothing "happens" at that instant unless a
  // request happens to hit CompanyAccessGuard), this is an explicit action
  // with a clear moment to notify from.
  async setActive(id: string, isActive: boolean) {
    const company = await this.prisma.company.findFirst({ where: { id } });
    if (!company) throw new NotFoundException('Company not found');
    const updated = await this.prisma.company.update({
      where: { id },
      // Deactivating sets accessBlockedNotifiedAt up front so
      // CompanyAccessGuard's lazy expiry-notify never fires a second,
      // redundant notification for this same suspension.
      data: { isActive, accessBlockedNotifiedAt: isActive ? null : new Date() },
    });
    await this.notifyAccessChange(id, company.name, isActive);
    return updated;
  }

  // SUPER_ADMIN-only (enforced by @Roles('SUPER_ADMIN') on the controller
  // route) — the automatic, time-based counterpart to setActive() above. Null
  // clears the expiry (no auto-lockout). Checked live by CompanyAccessGuard
  // and AuthServiceImpl.assertHasActiveCompany via isCompanyAccessible, not
  // flipped by a nightly job, so it takes effect to the second — the actual
  // subscription pause/resume mechanism, distinct from the manual isActive
  // suspend switch.
  async setSubscriptionExpiry(id: string, expiresAt: Date | null) {
    const company = await this.prisma.company.findFirst({ where: { id } });
    if (!company) throw new NotFoundException('Company not found');
    const restoring = !expiresAt || expiresAt.getTime() > Date.now();
    const updated = await this.prisma.company.update({
      where: { id },
      data: {
        subscriptionExpiresAt: expiresAt,
        expiryReminderDays: null,
        ...(restoring ? { accessBlockedNotifiedAt: null, lastRenewalRequestedAt: null } : {}),
      },
    });
    if (restoring && company.isActive) {
      await Promise.all([
        this.notifications.notifyRole(id, COMPANY_ROLES, {
          type: 'ACCESS_RESTORED',
          title: 'Subscription renewed',
          message: `${company.name}'s subscription was renewed and access is available again.`,
        }),
        this.notifications.notifySuperAdmins(id, {
          type: 'ACCESS_RESTORED',
          title: 'Subscription renewed',
          message: `${company.name}'s subscription was renewed and access is available again.`,
          link: '/settings',
          referenceType: 'COMPANY',
          referenceId: id,
        }),
      ]);
    }
    return updated;
  }

  // Every non-SUPER_ADMIN role at the company loses access the same way
  // (CompanyAccessGuard doesn't distinguish STAFF/ACCOUNTANT/TEACHER from
  // ADMIN — only SUPER_ADMIN bypasses it), so everyone who's actually locked
  // out should hear about it, not just the ADMIN. No `link` here on purpose:
  // /settings isn't even a route TEACHER has (App.jsx's schoolRoutes only
  // gives them an explicit allowlist) — clicking would 404 them. There's
  // nothing role-specific to navigate to anyway; the banner already covers
  // the actionable part (Request Renewal) for whoever can use it.
  private async notifyAccessChange(companyId: string, companyName: string, restored: boolean): Promise<void> {
    await this.notifications.notifyRole(companyId, COMPANY_ROLES, restored
      ? {
          type: 'ACCESS_RESTORED',
          title: 'Welcome back!',
          message: `${companyName} is back up and running — everything's working again. Thanks for your patience!`,
        }
      : {
          type: 'ACCESS_SUSPENDED',
          title: 'Temporarily paused',
          message: `${companyName} has been paused by GeoInfosys. Your data is safe and untouched — we'll be back up and running again as soon as this is sorted out. Contact GeoInfosys for details.`,
        });
  }

  // ADMIN-only (enforced by @Roles('ADMIN') on the controller route) — the
  // "Request Renewal" button shown once a company's access is suspended
  // (deactivated or subscription expired). Notifies every SUPER_ADMIN;
  // lastRenewalRequestedAt drives a client-side cooldown on the button so
  // one ADMIN mashing it doesn't flood SUPER_ADMIN's inbox.
  // The admin may say which period/plan they want (Settings → Subscription).
  async requestRenewal(id: string, requestedByUserId: string, role: string, wish: { period?: BillingPeriod; planTier?: PlanTier; password?: string } = {}) {
    // Not covered by CompanyAccessGuard (this route's param is "id", not
    // "companyId" — deliberately, so a locked-out ADMIN can still reach it)
    // so membership is checked here instead, same as findOne/update/remove
    // above — otherwise any ADMIN could spam a renewal "request" for a
    // company they have nothing to do with just by guessing its id.
    await this.assertMembership(id, requestedByUserId, role);
    const [company, requester] = await Promise.all([
      this.prisma.company.findFirst({ where: { id } }),
      this.prisma.user.findUnique({ where: { id: requestedByUserId }, select: { name: true, email: true } }),
    ]);
    if (!company) throw new NotFoundException('Company not found');
    // A cheaper plan while the free Premium trial still runs ends Premium
    // early — the admin confirms that with their password (same check and
    // lockout as login), checked here so it can't be skipped.
    const daysGivenUp = trialDaysGivenUp(company, wish.planTier);
    if (daysGivenUp > 0) {
      if (!wish.password) {
        throw new BadRequestException(`Your free Premium trial still has ${daysGivenUp} day(s) left — enter your password to confirm you want to switch.`);
      }
      await confirmPassword(this.prisma, requestedByUserId, wish.password);
    }
    await this.prisma.company.update({ where: { id }, data: { lastRenewalRequestedAt: new Date() } });
    await this.notifications.notifySuperAdmins(id, {
      type: 'SUBSCRIPTION_RENEWAL_REQUESTED',
      title: 'Subscription renewal requested',
      message: `${requester?.name ?? requester?.email ?? 'An admin'} (${company.name}) requested a subscription renewal`
        + (wish.period || wish.planTier
          ? `: ${[wish.planTier && PLAN_TIER_LABELS[wish.planTier], wish.period && BILLING_PERIOD_LABELS[wish.period]].filter(Boolean).join(', ')}.`
          : '.')
        + (daysGivenUp > 0 ? ` This ends the free Premium trial early (${daysGivenUp} day(s) left) — confirmed with their password.` : ''),
      link: '/settings',
      referenceType: 'COMPANY',
      referenceId: id,
    });
    return { requested: true };
  }

  // SUPER_ADMIN-only — every company across the whole platform, regardless of
  // whether this SUPER_ADMIN happens to be linked to it (findAll/getUserCompanies
  // above are deliberately userId-scoped for the "switch active company" UI;
  // this is the platform-operator view instead). Includes each company's
  // ADMIN(s) so the Clients screen can show/edit their maxCompanies inline.
  async findAllForSuperAdmin() {
    const companies = await this.prisma.company.findMany({
      include: {
        userCompanies: {
          include: {
            user: {
              select: {
                id: true, name: true, email: true, role: true,
                maxCompanies: true, isActive: true, lastLoginAt: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return companies.map(({ userCompanies, ...company }) => ({
      ...company,
      admins: userCompanies.filter((uc) => uc.user.role === 'ADMIN').map((uc) => uc.user),
    }));
  }

  // Deleting a company also deletes the logins that belonged ONLY to it — an
  // account with no company can't sign in anywhere, and leaving it behind kept
  // its email "taken" (setting the client up again failed with "A user with
  // this email already exists"). Users who also belong to another company stay;
  // if this was their default company, another one becomes the default.
  // SUPER_ADMINs are never removed. All in one transaction.
  async remove(id: string, userId: string, role: string) {
    await this.assertMembership(id, userId, role);
    return this.prisma.$transaction(async (tx) => {
      const members = await tx.userCompany.findMany({
        where: { companyId: id },
        select: { userId: true, isDefault: true, user: { select: { role: true, userCompanies: { where: { companyId: { not: id } }, select: { companyId: true, isDefault: true }, orderBy: { createdAt: 'asc' } } } } },
      });
      const deleted = await tx.company.delete({ where: { id } });

      const orphanIds = members
        .filter((m) => m.user.role !== 'SUPER_ADMIN' && m.user.userCompanies.length === 0)
        .map((m) => m.userId);
      if (orphanIds.length) await tx.user.deleteMany({ where: { id: { in: orphanIds } } });

      for (const m of members) {
        const others = m.user.userCompanies;
        if (m.isDefault && others.length > 0 && !others.some((o) => o.isDefault)) {
          await tx.userCompany.update({
            where: { userId_companyId: { userId: m.userId, companyId: others[0].companyId } },
            data: { isDefault: true },
          });
        }
      }
      return deleted;
    });
  }

  // ─── Payroll Settings ────────────────────────────────────────────────────────

  async getPayrollSettings(companyId: string, userId: string, role: string) {
    await this.assertMembership(companyId, userId, role);
    const settings = await this.prisma.companyPayrollSettings.findUnique({ where: { companyId } });
    if (!settings) throw new NotFoundException('Payroll settings not configured');
    return settings;
  }

  async upsertPayrollSettings(companyId: string, userId: string, role: string, data: {
    ssfApplicable?: boolean;
    ssfEmployeeRate?: number;
    ssfEmployerRate?: number;
    pitApplicable?: boolean;
    dashainBonusApplicable?: boolean;
    dashainBonusMonth?: string;
    workingDaysPerMonth?: number;
    overtimeRatePerHour?: number;
    attendanceDeductionEnabled?: boolean;
    standardStartTime?: string | null;
    standardEndTime?: string | null;
  }) {
    await this.assertMembership(companyId, userId, role);
    return this.prisma.companyPayrollSettings.upsert({
      where: { companyId },
      create: { companyId, ...data },
      update: data,
    });
  }

  // ADMIN-only (enforced by the controller) — claim the single three-day
  // grace period. The conditional update is the one-time-use lock: concurrent
  // clicks can only claim it once, even before the frontend refreshes.
  async extendSubscription(id: string, requestedByUserId: string, role: string) {
    await this.assertMembership(id, requestedByUserId, role);
    const company = await this.prisma.company.findFirst({ where: { id } });
    if (!company) throw new NotFoundException('Company not found');
    const now = new Date();
    if (!company.isActive || !company.subscriptionExpiresAt || company.subscriptionExpiresAt.getTime() > now.getTime()) {
      throw new BadRequestException('The three-day extension is only available after subscription expiry.');
    }

    const extensionExpiresAt = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    const claimed = await this.prisma.company.updateMany({
      where: { id, subscriptionExtensionUsedAt: null, isActive: true, subscriptionExpiresAt: { lte: now } },
      data: {
        subscriptionExpiresAt: extensionExpiresAt,
        subscriptionExtensionUsedAt: now,
        subscriptionExtensionExpiresAt: extensionExpiresAt,
        accessBlockedNotifiedAt: null,
      },
    });
    if (claimed.count === 0) {
      throw new BadRequestException('The three-day extension has already been used.');
    }

    const requester = await this.prisma.user.findUnique({ where: { id: requestedByUserId }, select: { name: true, email: true } });
    await this.notifications.notifySuperAdmins(id, {
      type: 'SUBSCRIPTION_EXTENDED',
      title: 'Three-day subscription extension used',
      message: `${requester?.name ?? requester?.email ?? 'An admin'} (${company.name}) used the one-time three-day subscription extension.`,
      link: '/settings',
      referenceType: 'COMPANY',
      referenceId: id,
    });
    return { subscriptionExpiresAt: extensionExpiresAt, subscriptionExtensionUsedAt: now };
  }
}

// PAN / VAT number: 9 digits (Nepal). Email: a real address. Blank = none.
function assertCompanyDetails(data: Record<string, unknown>) {
  for (const k of ['panVat', 'email', 'phone', 'name'] as const) {
    if (typeof data[k] === 'string') data[k] = (data[k] as string).trim();
  }
  if (data.name !== undefined && !data.name) throw new BadRequestException('Company name is required');
  if (data.panVat && !/^\d{9}$/.test(String(data.panVat))) throw new BadRequestException('PAN / VAT number must be 9 digits');
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(data.email))) throw new BadRequestException('Enter a valid email address');
  for (const k of ['panVat', 'email', 'phone'] as const) if (data[k] === '') data[k] = null;
  assertVatSettings(data);
}

// VAT filing (monthly, or four-monthly when IRD allows it) and the IRD
// approval to issue electronic bills (number and date, printed on bills).
function assertVatSettings(data: Record<string, unknown>) {
  if (data.vatSubmissionFreq === '') data.vatSubmissionFreq = null;
  if (data.vatSubmissionFreq != null && !['MONTHLY', 'TRIMESTERLY'].includes(String(data.vatSubmissionFreq))) {
    throw new BadRequestException('VAT filing must be MONTHLY or TRIMESTERLY');
  }
  if (data.irdBillingApprovalNumber !== undefined) {
    if (data.irdBillingApprovalNumber !== null && typeof data.irdBillingApprovalNumber !== 'string') throw new BadRequestException('IRD approval number must be text');
    const n = typeof data.irdBillingApprovalNumber === 'string' ? data.irdBillingApprovalNumber.trim() : null;
    if (n && n.length > 60) throw new BadRequestException('IRD approval number is too long (60 characters at most)');
    data.irdBillingApprovalNumber = n || null;
  }
  if (data.irdBillingApprovalDate !== undefined) {
    const v = data.irdBillingApprovalDate;
    if (v === null || v === '') data.irdBillingApprovalDate = null;
    else {
      const day = typeof v === 'string' ? v.slice(0, 10) : '';
      const d = new Date(`${day}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) {
        throw new BadRequestException('IRD approval date must be a date (YYYY-MM-DD)');
      }
      if (day > nepalToday()) throw new BadRequestException('IRD approval date cannot be in the future');
      data.irdBillingApprovalDate = d;
    }
  }
}
