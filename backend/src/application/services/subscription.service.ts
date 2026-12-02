import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { isCompanyAccessible } from '../../../core/modules/company-access';
import { countActiveLogins } from '../../../core/utils/plan-limits';
import { NotificationServiceImpl } from './notification.service.impl';
import {
  adToBs, addMonths, maxUsersFor, productLineFor, priceForPeriod,
  DEFAULT_PLAN_PRICES, PRODUCT_LINES, PLAN_TIERS, PLAN_TIER_LABELS, PRODUCT_LINE_LABELS,
  BILLING_PERIOD_MONTHS, FIRST_TERM_MONTHS, PLAN_TIER_RANK, planChangeQuote,
  type ActivatePlanDTO, type RenewPlanDTO, type UpdatePlanPriceDTO, type ProductLine, type PlanTier, type BillingPeriod,
} from '@easy-books/shared';

const DAY_MS = 24 * 60 * 60 * 1000;
const COMPANY_ROLES = ['ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER'];

type PriceRow = Prisma.PlanPriceGetPayload<object>;
type PaymentRow = Prisma.SubscriptionPaymentGetPayload<object>;

// OneBook plans: price list, what a company is on, and what it paid
// GeoInfosys. The free trial is set when a company is created
// (trialPlanFields); everything after that goes through activate/renew here.
@Injectable()
export class SubscriptionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationServiceImpl,
  ) {}

  // ── Price list ─────────────────────────────────────────────────────────
  // Filled from the price sheet the first time it's read (fresh databases,
  // production after the migration); edits made in Settings are kept.
  private async ensurePrices() {
    if ((await this.prisma.planPrice.count()) >= DEFAULT_PLAN_PRICES.length) return;
    await this.prisma.planPrice.createMany({ data: DEFAULT_PLAN_PRICES, skipDuplicates: true });
  }

  private static toPrice(r: PriceRow) {
    return {
      id: r.id, productLine: r.productLine, tier: r.tier,
      installationFee: Number(r.installationFee), monthly: Number(r.monthly), quarterly: Number(r.quarterly),
      halfYearly: Number(r.halfYearly), yearly: Number(r.yearly), updatedAt: r.updatedAt,
    };
  }

  private static order(rows: PriceRow[]) {
    const rank = (r: PriceRow) => PRODUCT_LINES.indexOf(r.productLine as ProductLine) * 10 + PLAN_TIERS.indexOf(r.tier as PlanTier);
    return [...rows].sort((a, b) => rank(a) - rank(b)).map(SubscriptionService.toPrice);
  }

  async listPrices() {
    await this.ensurePrices();
    return SubscriptionService.order(await this.prisma.planPrice.findMany());
  }

  async updatePrice(id: string, dto: UpdatePlanPriceDTO) {
    const row = await this.prisma.planPrice.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Price not found');
    return SubscriptionService.toPrice(await this.prisma.planPrice.update({ where: { id }, data: dto }));
  }

  private async priceFor(productLine: string, tier: string) {
    await this.ensurePrices();
    const row = await this.prisma.planPrice.findUnique({ where: { productLine_tier: { productLine, tier } } });
    if (!row) throw new BadRequestException(`No price is set for ${productLine} ${tier}`);
    return SubscriptionService.toPrice(row);
  }

  // ── A company's plan ───────────────────────────────────────────────────
  private static toPayment(p: PaymentRow) {
    return { ...p, amount: Number(p.amount) };
  }

  async getForCompany(companyId: string, userId: string, role: string) {
    if (role !== 'SUPER_ADMIN') {
      const member = await this.prisma.userCompany.findFirst({ where: { userId, companyId }, select: { id: true } });
      if (!member) throw new ForbiddenException('You do not have access to this company');
    }
    await this.applyPendingTiers(companyId);
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');

    const productLine = (company.productLine ?? productLineFor(company.businessType)) as ProductLine;
    await this.ensurePrices();
    const [active, prices, payments] = await Promise.all([
      countActiveLogins(this.prisma, companyId),
      this.prisma.planPrice.findMany({ where: { productLine } }),
      this.prisma.subscriptionPayment.findMany({ where: { companyId }, orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }] }),
    ]);
    const expires = company.subscriptionExpiresAt;
    const now = Date.now();
    return {
      companyId,
      companyName: company.name,
      productLine,
      productLineLabel: PRODUCT_LINE_LABELS[productLine],
      planTier: company.planTier,
      // A downgrade waiting for the paid period to end.
      pendingPlanTier: company.pendingPlanTier,
      pendingPlanFrom: company.pendingPlanFrom,
      planStatus: company.planStatus,
      subscriptionStartedAt: company.subscriptionStartedAt,
      trialEndsAt: company.trialEndsAt,
      subscriptionExpiresAt: expires,
      isExpired: !!expires && expires.getTime() <= now,
      daysLeft: expires ? Math.max(0, Math.ceil((expires.getTime() - now) / DAY_MS)) : null,
      lastRenewalRequestedAt: company.lastRenewalRequestedAt,
      users: { active, max: maxUsersFor(company.planTier) },
      prices: SubscriptionService.order(prices),
      payments: payments.map(SubscriptionService.toPayment),
    };
  }

  // Downgrading to a tier with a user limit while more logins are active
  // would leave the company over its plan — refuse until they're suspended.
  private async assertTierFits(companyId: string, companyName: string, tier: string) {
    const max = maxUsersFor(tier);
    if (max == null) return;
    const active = await countActiveLogins(this.prisma, companyId);
    if (active > max) {
      throw new BadRequestException(
        `The ${PLAN_TIER_LABELS[tier as PlanTier]} plan includes only the admin login, but ${companyName} has ${active} active logins. ` +
        'Suspend the other users first (Settings → Users), then try again.',
      );
    }
  }

  // SUB-<BS year>-0001, one sequence across all clients — GeoInfosys's own
  // receipts. The advisory lock keeps two saves from taking the same number.
  private async nextReceiptNumberTx(tx: Prisma.TransactionClient, at: Date) {
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('subscription_receipt'))`);
    const prefix = `SUB-${adToBs(at).slice(0, 4)}-`;
    const last = await tx.subscriptionPayment.findFirst({
      where: { receiptNumber: { startsWith: prefix } },
      orderBy: { receiptNumber: 'desc' },
      select: { receiptNumber: true },
    });
    const n = last ? Number(last.receiptNumber.slice(prefix.length)) + 1 : 1;
    return `${prefix}${String(n).padStart(4, '0')}`;
  }

  // Saves the payment and the company's new plan together; tells everyone at
  // the company when this brings them back from an expired plan.
  private async record(
    company: { id: string; name: string; isActive: boolean; subscriptionExpiresAt: Date | null },
    payment: Omit<Prisma.SubscriptionPaymentUncheckedCreateInput, 'receiptNumber' | 'companyId'>,
    companyData: Prisma.CompanyUpdateInput,
  ) {
    const wasLockedOut = company.isActive && !isCompanyAccessible(company);
    const saved = await this.prisma.$transaction(async (tx) => {
      const receiptNumber = await this.nextReceiptNumberTx(tx, new Date());
      const row = await tx.subscriptionPayment.create({ data: { ...payment, companyId: company.id, receiptNumber } });
      await tx.company.update({
        where: { id: company.id },
        data: { ...companyData, accessBlockedNotifiedAt: null, lastRenewalRequestedAt: null, expiryReminderDays: null },
      });
      return row;
    });
    if (wasLockedOut) {
      const message = `${company.name}'s subscription was renewed and access is available again.`;
      await this.notifications.notifyRole(company.id, COMPANY_ROLES, { type: 'ACCESS_RESTORED', title: 'Subscription renewed', message });
    }
    const updated = await this.prisma.company.findUnique({
      where: { id: company.id },
      select: { id: true, productLine: true, planTier: true, planStatus: true, subscriptionStartedAt: true, subscriptionExpiresAt: true },
    });
    return { company: updated, payment: SubscriptionService.toPayment(saved) };
  }

  // First purchase: the installation fee buys one year of the chosen tier.
  // Bought during the free trial, the year starts when the trial would have
  // ended (buying early never costs the client trial days); the chosen tier
  // applies straight away. After the trial ran out — or for a company set up
  // before plans existed — the year starts today. carryTrial=false: paid at
  // sign-up (provisioning), so there is no trial to carry over.
  async activate(companyId: string, dto: ActivatePlanDTO, recordedById: string, { carryTrial = true } = {}) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');
    if (company.planStatus === 'ACTIVE') {
      throw new BadRequestException(`${company.name} has already bought a plan — use Renew to extend or change it.`);
    }
    const productLine = dto.productLine ?? company.productLine ?? productLineFor(company.businessType);
    await this.assertTierFits(companyId, company.name, dto.planTier);
    const price = await this.priceFor(productLine, dto.planTier);
    const now = new Date();
    const trialLeft = carryTrial && company.planStatus === 'TRIAL' && company.trialEndsAt && company.trialEndsAt.getTime() > now.getTime();
    const start = trialLeft ? company.trialEndsAt! : now;
    const end = addMonths(start, FIRST_TERM_MONTHS);
    return this.record(company, {
      kind: 'ACTIVATION', planTier: dto.planTier, period: 'YEARLY', months: FIRST_TERM_MONTHS,
      amount: dto.amount ?? price.installationFee, paymentMethod: dto.paymentMethod,
      reference: dto.reference || null, note: dto.note || null, paidAt: dto.paidAt ?? now,
      periodStart: start, periodEnd: end, recordedById,
    }, {
      productLine, planTier: dto.planTier, planStatus: 'ACTIVE', subscriptionStartedAt: now, subscriptionExpiresAt: end,
    });
  }

  // Renewal (shared planChangeQuote):
  //   same plan       — added on top of the current expiry (no days lost)
  //   upgrade         — starts today; the unused days of the current plan are
  //                     taken off the price (left-over credit = extra days)
  //   downgrade       — the current plan runs to its end, the new one starts then
  //   plan ran out    — starts today
  async renew(companyId: string, dto: RenewPlanDTO, recordedById: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');
    if (company.planStatus !== 'ACTIVE' || !company.planTier) {
      throw new BadRequestException(
        `${company.name} hasn't bought a plan yet — activate it first (installation fee, includes the first year).`,
      );
    }
    const tier = (dto.planTier ?? company.planTier) as PlanTier;
    if (tier !== company.planTier) await this.assertTierFits(companyId, company.name, tier);
    const productLine = company.productLine ?? productLineFor(company.businessType);
    const quote = await this.quote(company, tier, dto.period);
    const months = BILLING_PERIOD_MONTHS[dto.period];
    // A downgrade waits for the paid period to end; anything else applies now.
    const companyData = quote.change === 'DOWNGRADE'
      ? { productLine, subscriptionExpiresAt: quote.endsAt, pendingPlanTier: tier, pendingPlanFrom: company.pendingPlanTier === tier && company.pendingPlanFrom ? company.pendingPlanFrom : quote.tierFrom }
      : { productLine, planTier: tier, subscriptionExpiresAt: quote.endsAt, pendingPlanTier: null, pendingPlanFrom: null };
    return this.record(company, {
      kind: 'RENEWAL', planTier: tier, period: dto.period, months,
      amount: dto.amount ?? quote.amount, paymentMethod: dto.paymentMethod,
      reference: dto.reference || null, note: dto.note || quoteNote(quote, company.planTier as PlanTier, tier), paidAt: dto.paidAt ?? new Date(),
      periodStart: quote.startsAt, periodEnd: quote.endsAt, recordedById,
    }, companyData);
  }

  // What a renewal with this tier and period would do (no payment saved).
  async renewalQuote(companyId: string, tier: PlanTier, period: BillingPeriod) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw new NotFoundException('Company not found');
    if (!PLAN_TIER_RANK[tier] || !BILLING_PERIOD_MONTHS[period]) throw new BadRequestException('Choose a plan and a period');
    return this.quote(company, tier, period);
  }

  private async quote(company: { productLine: string | null; businessType: string | null; planTier: string | null; subscriptionExpiresAt: Date | null }, tier: PlanTier, period: BillingPeriod) {
    const productLine = company.productLine ?? productLineFor(company.businessType);
    const [price, current] = await Promise.all([
      this.priceFor(productLine, tier),
      company.planTier ? this.priceFor(productLine, company.planTier) : Promise.resolve(null),
    ]);
    return planChangeQuote({
      currentTier: (company.planTier as PlanTier) ?? null, expiresAt: company.subscriptionExpiresAt, now: new Date(),
      newTier: tier, period, newPrice: priceForPeriod(price, period), newYearlyPrice: price.yearly, currentYearlyPrice: current?.yearly ?? null,
    });
  }

  // A downgrade's date has come: the company is on the new tier from now.
  async applyPendingTiers(companyId?: string) {
    const due = await this.prisma.company.findMany({
      where: { ...(companyId ? { id: companyId } : {}), pendingPlanTier: { not: null }, pendingPlanFrom: { lte: new Date() } },
      select: { id: true, name: true, pendingPlanTier: true },
    });
    for (const c of due) {
      const done = await this.prisma.company.updateMany({
        where: { id: c.id, pendingPlanTier: c.pendingPlanTier },
        data: { planTier: c.pendingPlanTier, pendingPlanTier: null, pendingPlanFrom: null },
      });
      if (!done.count) continue;
      try {
        await this.notifications.notifyRole(c.id, ['ADMIN'], {
          type: 'SYSTEM_AUTOMATION',
          title: `Plan changed to ${PLAN_TIER_LABELS[c.pendingPlanTier as PlanTier] ?? c.pendingPlanTier}`,
          message: `${c.name}'s previous plan period ended; the ${PLAN_TIER_LABELS[c.pendingPlanTier as PlanTier] ?? ''} plan you chose is now active.`,
          link: '/settings',
        });
      } catch {
        // the plan change itself is done; a failed notice is not
      }
    }
    return due.length;
  }
}

// The receipt's note says what the change did, unless one was typed.
function quoteNote(q: ReturnType<typeof planChangeQuote>, from: PlanTier, to: PlanTier) {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  if (q.change === 'UPGRADE') {
    return `Upgrade ${PLAN_TIER_LABELS[from]} → ${PLAN_TIER_LABELS[to]} from today: Rs ${q.credit} credit for ${q.unusedDays} unused days${q.extraDays ? ` (${q.extraDays} extra days)` : ''}`;
  }
  if (q.change === 'DOWNGRADE') return `${PLAN_TIER_LABELS[to]} from ${day(q.tierFrom!)} (${PLAN_TIER_LABELS[from]} until then)`;
  return null;
}
