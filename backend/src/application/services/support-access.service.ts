import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { NotificationServiceImpl } from './notification.service.impl';
import { MailService } from './mail.service';
import { billAttachmentUrls } from '../../../core/utils/bill-attachments';
import {
  accessIsOn, activeSupportSession, EMERGENCY_SESSION_HOURS, SUPPORT_LEVELS, SUPPORT_SESSION_HOURS, SupportLevel,
} from '../../../core/utils/support-session';

// Client data is private (see core/utils/support-session.ts). The client's
// ADMIN turns GeoInfosys support access on or off; GeoInfosys staff open a
// support session with a reason; the client is told and sees the history.

const ACCESS_VALUES = ['OFF', ...SUPPORT_LEVELS] as const;
const DURATIONS: Record<string, number | null> = { '24h': 24 * 3600e3, '7d': 7 * 86400e3, untilOff: null };
// What GeoInfosys may ask for; an unanswered request expires.
const REQUEST_DURATIONS = ['24h', '7d'] as const;
const REQUEST_EXPIRY_DAYS = 7;
const HELP_ACTIVE = ['OPEN', 'IN_PROGRESS'];
const MAX_PROBLEM = 2000;
const MIN_REASON = 10;
const MAX_REASON = 500;

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
// Nepal time, e.g. "2026-12-20 15:30"
const nepalTime = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(d).replace(',', '');
const levelText = (level: string) => (level === 'FULL' ? 'view and fix' : 'view only');
const RANK: Record<string, number> = { OFF: 0, VIEW: 1, FULL: 2 };
// Rounding room when comparing "24 hours from now" worked out a moment apart.
const SLACK_MS = 60e3;
const durationText = (d: string) => (d === '7d' ? '7 days' : '24 hours');

type Caller = { sub: string; role: string };

@Injectable()
export class SupportAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationServiceImpl,
    private readonly mail: MailService,
  ) {}

  // What the client allowed right now (an expired permission reads as OFF).
  async getAccess(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId }, select: { supportAccess: true, supportAccessUntil: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    const on = accessIsOn(company);
    const active = await this.prisma.supportSession.findMany({
      where: { companyId, endedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, userName: true, reason: true, kind: true, level: true, startedAt: true, expiresAt: true },
      orderBy: { startedAt: 'desc' },
    });
    return {
      access: on ? company.supportAccess : 'OFF',
      until: on ? company.supportAccessUntil : null,
      // A GRANTED session only counts while the permission is on.
      activeSessions: active.filter((s) => s.kind === 'EMERGENCY' || on),
    };
  }

  // GeoInfosys: what the client allows right now, and the request waiting for
  // their answer — read fresh each time "Open client" is used, so a permission
  // given a moment ago counts.
  async clientAccess(companyId: string) {
    const { access, until } = await this.getAccess(companyId);
    return { access, until, request: await this.pendingRequest(companyId) };
  }

  // The client's ADMIN only — never GeoInfosys, even inside a session.
  async setAccess(companyId: string, caller: Caller, body: { access?: unknown; duration?: unknown }, opts: { tellSupport?: boolean } = {}) {
    if (caller.role === 'SUPER_ADMIN') throw new ForbiddenException('Only the client can change support access');
    const access = String(body?.access ?? '');
    if (!(ACCESS_VALUES as readonly string[]).includes(access)) throw new BadRequestException('Choose Off, View only or View and fix');
    let until: Date | null = null;
    if (access !== 'OFF') {
      const duration = String(body?.duration ?? '');
      if (!(duration in DURATIONS)) throw new BadRequestException('Choose 24 hours, 7 days or until turned off');
      const ms = DURATIONS[duration];
      until = ms == null ? null : new Date(Date.now() + ms);
    }
    return this.applyAccess(companyId, caller, access, until, opts);
  }

  private async applyAccess(companyId: string, caller: Caller, access: string, until: Date | null, opts: { tellSupport?: boolean } = {}) {
    const [user, company] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } }),
      this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
    ]);
    if (!company) throw new NotFoundException('Company not found');
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.company.update({ where: { id: companyId }, data: { supportAccess: access, supportAccessUntil: until } });
      await tx.supportAccessChange.create({
        data: { companyId, byUserId: caller.sub, byName: user?.name ?? 'Admin', access, until },
      });
      const open = { companyId, kind: 'GRANTED', endedAt: null, expiresAt: { gt: now } };
      if (access === 'OFF') {
        // Off means off: open sessions end now.
        await tx.supportSession.updateMany({ where: open, data: { endedAt: now } });
      } else {
        // Open sessions follow the new permission: its level, and never past it.
        await tx.supportSession.updateMany({ where: open, data: { level: access } });
        if (until) await tx.supportSession.updateMany({ where: { ...open, expiresAt: { gt: until } }, data: { expiresAt: until } });
        // A waiting GeoInfosys request this access already covers is answered
        // by it, so the client isn't asked again for what they just gave.
        const waiting = await tx.supportAccessRequest.findMany({ where: { companyId, status: 'PENDING', expiresAt: { gt: now } } });
        const covered = waiting.filter((r) => RANK[access] >= RANK[r.level]
          && (until === null || until.getTime() - now.getTime() >= DURATIONS[r.duration]! - SLACK_MS));
        if (covered.length) {
          await tx.supportAccessRequest.updateMany({
            where: { id: { in: covered.map((r) => r.id) }, status: 'PENDING' },
            data: { status: 'ACCEPTED', answeredAt: now, answeredById: caller.sub, answeredByName: user?.name ?? 'Admin' },
          });
        }
      }
    });
    // Answering a request tells the one who asked instead (answerRequest).
    if (opts.tellSupport !== false) await this.notifications.notifySuperAdmins(companyId, {
      type: 'SUPPORT_ACCESS',
      title: access === 'OFF' ? 'Support access turned off' : 'Support access allowed',
      message: access === 'OFF'
        ? `${company.name} turned GeoInfosys support access off.`
        : `${company.name} allowed ${levelText(access)} support access ${until ? `until ${nepalTime(until)}` : 'until they turn it off'}.`,
      link: '/settings',
      referenceType: 'COMPANY',
      referenceId: companyId,
    }).catch(() => {});
    return this.getAccess(companyId);
  }

  // GeoInfosys opens a client's data: with permission, or as an emergency.
  async startSession(caller: Caller, body: { companyId?: unknown; reason?: unknown; emergency?: unknown; confirmName?: unknown }) {
    const companyId = String(body?.companyId ?? '');
    const reason = String(body?.reason ?? '').trim();
    if (reason.length < MIN_REASON) throw new BadRequestException(`Write the reason (at least ${MIN_REASON} characters) — the client will see it`);
    if (reason.length > MAX_REASON) throw new BadRequestException(`Keep the reason under ${MAX_REASON} characters`);
    const company = await this.prisma.company.findUnique({
      where: { id: companyId }, select: { id: true, name: true, supportAccess: true, supportAccessUntil: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    const emergency = body?.emergency === true;
    const now = Date.now();
    let level: SupportLevel;
    let expiresAt: Date;
    if (emergency) {
      const typed = String(body?.confirmName ?? '').trim().toLowerCase();
      if (typed !== company.name.trim().toLowerCase()) {
        throw new BadRequestException('Type the company name exactly to confirm emergency access');
      }
      level = 'FULL';
      expiresAt = new Date(now + EMERGENCY_SESSION_HOURS * 3600e3);
    } else {
      if (!accessIsOn(company)) {
        throw new ForbiddenException('This client has not allowed support access. Ask them to allow it in Settings → Security, or use emergency access.');
      }
      level = company.supportAccess as SupportLevel;
      const cap = now + SUPPORT_SESSION_HOURS * 3600e3;
      expiresAt = new Date(company.supportAccessUntil ? Math.min(cap, company.supportAccessUntil.getTime()) : cap);
    }
    const staff = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true, email: true } });
    const session = await this.prisma.$transaction(async (tx) => {
      // One open session per person per client: a new reason starts a new one.
      await tx.supportSession.updateMany({
        where: { userId: caller.sub, companyId, endedAt: null, expiresAt: { gt: new Date(now) } },
        data: { endedAt: new Date(now) },
      });
      return tx.supportSession.create({
        data: {
          companyId, userId: caller.sub, userName: staff?.name ?? 'GeoInfosys', userEmail: staff?.email ?? '',
          reason, kind: emergency ? 'EMERGENCY' : 'GRANTED', level, expiresAt,
        },
      });
    });
    await this.tellClient(company, session);
    return { ...session, companyName: company.name };
  }

  // ── Requests: GeoInfosys asks, the client's admin accepts or rejects ──

  // GeoInfosys asks for VIEW or FULL access for 24 hours or 7 days. Opens
  // nothing: the client's admins get a notification and an email.
  async requestAccess(caller: Caller, body: { companyId?: unknown; reason?: unknown; level?: unknown; duration?: unknown }) {
    const companyId = String(body?.companyId ?? '');
    const reason = String(body?.reason ?? '').trim();
    const level = String(body?.level ?? '');
    const duration = String(body?.duration ?? '');
    if (reason.length < MIN_REASON) throw new BadRequestException(`Write the reason (at least ${MIN_REASON} characters) — the client will see it`);
    if (reason.length > MAX_REASON) throw new BadRequestException(`Keep the reason under ${MAX_REASON} characters`);
    if (!(SUPPORT_LEVELS as readonly string[]).includes(level)) throw new BadRequestException('Choose View only or View and fix');
    if (!(REQUEST_DURATIONS as readonly string[]).includes(duration)) throw new BadRequestException('Choose 24 hours or 7 days');
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
    if (!company) throw new NotFoundException('Company not found');
    if (await this.pendingRequest(companyId)) {
      throw new ConflictException('A request to this client is already waiting for their answer');
    }
    const staff = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } });
    const who = staff?.name ?? 'GeoInfosys';
    const request = await this.prisma.supportAccessRequest.create({
      data: {
        companyId, requestedById: caller.sub, requestedByName: who, reason, level, duration,
        expiresAt: new Date(Date.now() + REQUEST_EXPIRY_DAYS * 86400e3),
      },
    });
    const asked = `${levelText(level)} for ${durationText(duration)}`;
    const title = 'GeoInfosys support asks for access';
    await this.notifications.notifyRole(company.id, ['ADMIN'], {
      type: 'SUPPORT_ACCESS', title,
      message: `${who} (GeoInfosys support) asks for ${asked} to ${company.name}. Reason: ${reason}. Accept or reject it in Settings → Security.`,
      link: '/settings?tab=security',
      referenceType: 'SUPPORT_REQUEST',
      referenceId: request.id,
    }).catch(() => {});
    const admins = await this.prisma.userCompany.findMany({
      where: { companyId: company.id, user: { role: 'ADMIN', isActive: true } },
      select: { user: { select: { email: true, name: true } } },
    });
    for (const { user } of admins) {
      const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:600px;margin:24px auto">
<h2 style="margin:0 0 12px">${esc(title)}</h2>
<p>Namaste ${esc(user.name)},</p>
<p><b>${esc(who)}</b> from GeoInfosys support asks to open <b>${esc(company.name)}</b> in OneBook.</p>
<table style="font-size:14px;border-collapse:collapse">
<tr><td style="padding:4px 12px 4px 0;color:#555">Access</td><td>${esc(levelText(level))}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#555">For</td><td>${esc(durationText(duration))}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#555">Reason</td><td>${esc(reason)}</td></tr>
</table>
<p>Nothing is opened yet. Log in to OneBook and go to <b>Settings → Security</b> to <b>Accept</b> or <b>Reject</b>. The request expires in ${REQUEST_EXPIRY_DAYS} days if you do not answer.</p>
<p style="color:#777;font-size:12px">If you did not expect this, reject it or call GeoInfosys.</p>
</body></html>`;
      await this.mail.sendSupportNotice(user.email, `GeoInfosys support asks to open ${company.name}`, html);
    }
    return this.requestView(request);
  }

  // The waiting request for a client (an expired one no longer counts).
  async pendingRequest(companyId: string) {
    const r = await this.prisma.supportAccessRequest.findFirst({
      where: { companyId, status: 'PENDING', expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    return r ? this.requestView(r) : null;
  }

  // Settings → Security: recent requests, newest first.
  async listRequests(companyId: string) {
    const rows = await this.prisma.supportAccessRequest.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((r) => this.requestView(r));
  }

  // The client's ADMIN answers. Accept opens access exactly as asked.
  async answerRequest(companyId: string, caller: Caller, id: string, accept: boolean) {
    if (caller.role === 'SUPER_ADMIN') throw new ForbiddenException('Only the client can answer a support request');
    const r = await this.prisma.supportAccessRequest.findFirst({ where: { id, companyId } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'PENDING') throw new ConflictException('This request was already answered');
    if (r.expiresAt.getTime() <= Date.now()) throw new ConflictException('This request expired. GeoInfosys can send a new one.');
    const user = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } });
    const done = await this.prisma.supportAccessRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: accept ? 'ACCEPTED' : 'REJECTED', answeredAt: new Date(), answeredById: caller.sub, answeredByName: user?.name ?? 'Admin' },
    });
    if (done.count === 0) throw new ConflictException('This request was already answered');
    // Accept opens what was asked, but never lowers what the client already
    // gave: the higher level and the later end stay.
    let level = r.level;
    let until: Date | null = new Date(Date.now() + DURATIONS[r.duration]!);
    if (accept) {
      const current = await this.prisma.company.findUnique({ where: { id: companyId }, select: { supportAccess: true, supportAccessUntil: true } });
      if (current && accessIsOn(current)) {
        if (RANK[current.supportAccess] > RANK[level]) level = current.supportAccess;
        if (current.supportAccessUntil === null) until = null;
        else if (current.supportAccessUntil > until) until = current.supportAccessUntil;
      }
      await this.applyAccess(companyId, caller, level, until, { tellSupport: false });
    }
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
    if (r.requestedById) {
      await this.prisma.notification.create({
        data: {
          companyId, userId: r.requestedById, type: 'SUPPORT_ACCESS',
          title: accept ? 'Support request accepted' : 'Support request declined',
          message: accept
            ? `${company?.name} accepted your request. Allowed now: ${levelText(level)} ${until ? `until ${nepalTime(until)}` : 'until they turn it off'}. You can open the client now.`
            : `${company?.name} declined your request (${levelText(r.level)}). Reason you gave: ${r.reason}`,
          link: '/settings',
          referenceType: 'COMPANY',
          referenceId: companyId,
        },
      }).catch(() => {});
    }
    const saved = await this.prisma.supportAccessRequest.findUnique({ where: { id } });
    return this.requestView(saved!);
  }

  private requestView(r: {
    id: string; requestedByName: string; reason: string; level: string; duration: string; status: string;
    createdAt: Date; expiresAt: Date; answeredAt: Date | null; answeredByName: string | null;
  }) {
    const expired = r.status === 'PENDING' && r.expiresAt.getTime() <= Date.now();
    return {
      id: r.id, requestedByName: r.requestedByName, reason: r.reason, level: r.level, duration: r.duration,
      status: expired ? 'EXPIRED' : r.status,
      createdAt: r.createdAt, expiresAt: r.expiresAt, answeredAt: r.answeredAt, answeredByName: r.answeredByName,
    };
  }

  // ── Help: the client's admin asks GeoInfosys for help ──
  // The request is the client's permission. Accepting it opens view-and-fix
  // access for the chosen time, counted from the accept; solving or
  // cancelling it turns access off.

  async askHelp(companyId: string, caller: Caller, body: { problem?: unknown; duration?: unknown; files?: unknown }) {
    if (caller.role !== 'ADMIN') throw new ForbiddenException('Only the company admin can ask GeoInfosys for help');
    const problem = String(body?.problem ?? '').trim();
    const duration = String(body?.duration ?? '');
    if (problem.length < MIN_REASON) throw new BadRequestException(`Describe the problem (at least ${MIN_REASON} characters)`);
    if (problem.length > MAX_PROBLEM) throw new BadRequestException(`Keep it under ${MAX_PROBLEM} characters`);
    if (!(REQUEST_DURATIONS as readonly string[]).includes(duration)) throw new BadRequestException('Choose 24 hours or 7 days');
    const files = billAttachmentUrls(companyId, body?.files);
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
    if (!company) throw new NotFoundException('Company not found');
    const open = await this.prisma.supportHelpRequest.findFirst({ where: { companyId, status: { in: HELP_ACTIVE } } });
    if (open) throw new ConflictException('You already have a help request open. Add to it by calling GeoInfosys, or cancel it first.');
    const user = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } });
    const who = user?.name ?? 'Admin';
    const help = await this.prisma.supportHelpRequest.create({
      data: { companyId, requestedById: caller.sub, requestedByName: who, problem, duration, ...(files.length ? { files } : {}) },
    });
    const title = `${company.name} needs help`;
    await this.notifications.notifySuperAdmins(companyId, {
      type: 'SUPPORT_ACCESS', title,
      message: `${who} (${company.name}) asks for help: ${problem}`,
      link: '/settings',
      referenceType: 'SUPPORT_HELP',
      referenceId: help.id,
    }).catch(() => {});
    const staff = await this.prisma.user.findMany({ where: { role: 'SUPER_ADMIN', isActive: true }, select: { email: true, name: true } });
    for (const s of staff) {
      const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:600px;margin:24px auto">
<h2 style="margin:0 0 12px">${esc(title)}</h2>
<p><b>${esc(who)}</b> from <b>${esc(company.name)}</b> asks GeoInfosys support for help.</p>
<p><b>Problem:</b> ${esc(problem)}</p>
<p>When you accept it in OneBook (Settings → Clients → Help requests), view and fix access opens for ${esc(durationText(duration))}.${files.length ? ` ${files.length} screenshot(s) attached in OneBook.` : ''}</p>
</body></html>`;
      await this.mail.sendSupportNotice(s.email, `Help request: ${company.name}`, html);
    }
    return this.helpView(help);
  }

  // The client's admin: their help requests, newest first.
  async listHelp(companyId: string) {
    const rows = await this.prisma.supportHelpRequest.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((r) => this.helpView(r));
  }

  // GeoInfosys: open and in-progress requests from every client.
  async openHelp() {
    const rows = await this.prisma.supportHelpRequest.findMany({
      where: { status: { in: HELP_ACTIVE } },
      orderBy: { createdAt: 'asc' },
      include: { company: { select: { name: true } } },
      take: 200,
    });
    return rows.map((r) => ({ ...this.helpView(r), companyId: r.companyId, companyName: r.company.name }));
  }

  // GeoInfosys accepts: view and fix opens at once (never shortening what the client already gave).
  async acceptHelp(caller: Caller, id: string) {
    const r = await this.prisma.supportHelpRequest.findUnique({ where: { id }, include: { company: { select: { name: true, supportAccess: true, supportAccessUntil: true } } } });
    if (!r) throw new NotFoundException('Help request not found');
    if (r.status !== 'OPEN') throw new ConflictException(r.status === 'IN_PROGRESS' ? 'Already accepted' : 'This help request is closed');
    const staff = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } });
    const who = staff?.name ?? 'GeoInfosys';
    const now = new Date();
    const want = new Date(now.getTime() + DURATIONS[r.duration]!);
    const current = r.company;
    const on = accessIsOn(current);
    const keepCurrent = on && current.supportAccess === 'FULL' && (!current.supportAccessUntil || current.supportAccessUntil >= want);
    const until = keepCurrent ? current.supportAccessUntil : want;
    const done = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.supportHelpRequest.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'IN_PROGRESS', acceptedAt: now, acceptedById: caller.sub, acceptedByName: who },
      });
      if (moved.count === 0) return false;
      if (!keepCurrent) {
        await tx.company.update({ where: { id: r.companyId }, data: { supportAccess: 'FULL', supportAccessUntil: until } });
        await tx.supportAccessChange.create({
          data: { companyId: r.companyId, byUserId: r.requestedById, byName: r.requestedByName, access: 'FULL', until, note: `Help request: ${r.problem}`.slice(0, 300) },
        });
        // Open sessions follow the new permission.
        await tx.supportSession.updateMany({ where: { companyId: r.companyId, kind: 'GRANTED', endedAt: null, expiresAt: { gt: now } }, data: { level: 'FULL' } });
      }
      return true;
    });
    if (!done) throw new ConflictException('Already accepted');
    await this.notifications.notifyRole(r.companyId, ['ADMIN'], {
      type: 'SUPPORT_ACCESS',
      title: 'GeoInfosys is helping you',
      message: `${who} (GeoInfosys support) accepted your help request and can view and fix your data ${until ? `until ${nepalTime(until)}` : 'until you turn it off'}. Problem: ${r.problem}`,
      link: '/settings?tab=security',
    }).catch(() => {});
    const saved = await this.prisma.supportHelpRequest.findUnique({ where: { id } });
    // The access now in force, so the screen can open the client straight away.
    return { ...this.helpView(saved!), companyId: r.companyId, companyName: r.company.name, supportAccess: 'FULL', supportAccessUntil: until };
  }

  // GeoInfosys marks it solved: access turns off, open sessions end, the client is told.
  async solveHelp(caller: Caller, id: string, body: { note?: unknown }) {
    const r = await this.prisma.supportHelpRequest.findUnique({ where: { id }, include: { company: { select: { name: true } } } });
    if (!r) throw new NotFoundException('Help request not found');
    if (r.status !== 'IN_PROGRESS') throw new ConflictException(r.status === 'OPEN' ? 'Accept it first' : 'This help request is closed');
    const note = String(body?.note ?? '').trim().slice(0, MAX_REASON) || null;
    const staff = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } });
    const who = staff?.name ?? 'GeoInfosys';
    await this.closeHelp(r.companyId, id, 'SOLVED', { solvedAt: new Date(), solvedByName: who, solvedNote: note }, `${who} (GeoInfosys support)`, 'Help request solved');
    const message = `${who} (GeoInfosys support) solved your help request${note ? `: ${note}` : '.'} Support access is now off. Problem: ${r.problem}`;
    await this.notifications.notifyRole(r.companyId, ['ADMIN'], {
      type: 'SUPPORT_ACCESS', title: 'Help request solved', message, link: '/settings?tab=security',
    }).catch(() => {});
    if (r.requestedById) {
      const asker = await this.prisma.user.findUnique({ where: { id: r.requestedById }, select: { email: true, name: true, isActive: true } });
      if (asker?.isActive) {
        const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:600px;margin:24px auto">
<h2 style="margin:0 0 12px">Your help request is solved</h2>
<p>Namaste ${esc(asker.name)},</p>
<p><b>${esc(who)}</b> from GeoInfosys support solved your request for <b>${esc(r.company.name)}</b>.</p>
<p><b>Your problem:</b> ${esc(r.problem)}</p>
${note ? `<p><b>What was done:</b> ${esc(note)}</p>` : ''}
<p>GeoInfosys support access is now off. Every page they opened and every change they made is listed in <b>Settings → Security</b>.</p>
</body></html>`;
        await this.mail.sendSupportNotice(asker.email, `Solved: your help request for ${r.company.name}`, html);
      }
    }
    const saved = await this.prisma.supportHelpRequest.findUnique({ where: { id } });
    return this.helpView(saved!);
  }

  // The client's admin cancels. If GeoInfosys was already helping, access turns off.
  async cancelHelp(companyId: string, caller: Caller, id: string) {
    if (caller.role !== 'ADMIN') throw new ForbiddenException('Only the company admin can cancel a help request');
    const r = await this.prisma.supportHelpRequest.findFirst({ where: { id, companyId } });
    if (!r) throw new NotFoundException('Help request not found');
    if (!HELP_ACTIVE.includes(r.status)) throw new ConflictException('This help request is closed');
    const user = await this.prisma.user.findUnique({ where: { id: caller.sub }, select: { name: true } });
    const wasHelping = r.status === 'IN_PROGRESS';
    if (wasHelping) {
      await this.closeHelp(companyId, id, 'CANCELLED', { cancelledAt: new Date() }, user?.name ?? 'Admin', 'Help request cancelled');
    } else {
      await this.prisma.supportHelpRequest.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    }
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
    await this.notifications.notifySuperAdmins(companyId, {
      type: 'SUPPORT_ACCESS', title: 'Help request cancelled',
      message: `${company?.name} cancelled their help request${wasHelping ? ' and support access is now off' : ''}: ${r.problem}`,
      link: '/settings',
    }).catch(() => {});
    const saved = await this.prisma.supportHelpRequest.findUnique({ where: { id } });
    return this.helpView(saved!);
  }

  // Close a help request and turn support access off (privacy), ending open sessions.
  private async closeHelp(companyId: string, id: string, status: 'SOLVED' | 'CANCELLED', data: Record<string, unknown>, byName: string, note: string) {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.supportHelpRequest.update({ where: { id }, data: { status, ...data } });
      await tx.company.update({ where: { id: companyId }, data: { supportAccess: 'OFF', supportAccessUntil: null } });
      await tx.supportAccessChange.create({ data: { companyId, byName, access: 'OFF', note } });
      await tx.supportSession.updateMany({ where: { companyId, kind: 'GRANTED', endedAt: null, expiresAt: { gt: now } }, data: { endedAt: now } });
    });
  }

  private helpView(r: {
    id: string; requestedByName: string; problem: string; files: unknown; duration: string; status: string; createdAt: Date;
    acceptedAt: Date | null; acceptedByName: string | null; solvedAt: Date | null; solvedByName: string | null; solvedNote: string | null; cancelledAt: Date | null;
  }) {
    return {
      id: r.id, requestedByName: r.requestedByName, problem: r.problem, files: Array.isArray(r.files) ? r.files : [],
      duration: r.duration, status: r.status, createdAt: r.createdAt,
      acceptedAt: r.acceptedAt, acceptedByName: r.acceptedByName,
      solvedAt: r.solvedAt, solvedByName: r.solvedByName, solvedNote: r.solvedNote, cancelledAt: r.cancelledAt,
    };
  }

  // The client's admins: an in-app notification and an email.
  private async tellClient(company: { id: string; name: string }, s: { userName: string; reason: string; kind: string; level: string; expiresAt: Date }) {
    const emergency = s.kind === 'EMERGENCY';
    const title = emergency ? 'Emergency access by GeoInfosys' : 'GeoInfosys support opened your data';
    const message = `${s.userName} (GeoInfosys support) opened ${company.name}, ${levelText(s.level)}, until ${nepalTime(s.expiresAt)}. Reason: ${s.reason}`;
    await this.notifications.notifyRole(company.id, ['ADMIN'], {
      type: 'SUPPORT_ACCESS', title, message, link: '/settings?tab=security',
    }).catch(() => {});
    const admins = await this.prisma.userCompany.findMany({
      where: { companyId: company.id, user: { role: 'ADMIN', isActive: true } },
      select: { user: { select: { email: true, name: true } } },
    });
    const subject = emergency
      ? `Emergency access to ${company.name} by GeoInfosys support`
      : `GeoInfosys support opened ${company.name}`;
    for (const { user } of admins) {
      const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#222;max-width:600px;margin:24px auto">
<h2 style="margin:0 0 12px">${esc(title)}</h2>
<p>Namaste ${esc(user.name)},</p>
<p><b>${esc(s.userName)}</b> from GeoInfosys support opened <b>${esc(company.name)}</b> in OneBook.</p>
<table style="font-size:14px;border-collapse:collapse">
<tr><td style="padding:4px 12px 4px 0;color:#555">Reason</td><td>${esc(s.reason)}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#555">Access</td><td>${esc(levelText(s.level))}${emergency ? ' (emergency — without your permission)' : ''}</td></tr>
<tr><td style="padding:4px 12px 4px 0;color:#555">Ends</td><td>${esc(nepalTime(s.expiresAt))} (Nepal time)</td></tr>
</table>
<p>Every page they open is recorded. See it in <b>Settings → Security</b>, where you can also turn support access off.</p>
<p style="color:#777;font-size:12px">If you did not expect this, reply to this email or call GeoInfosys.</p>
</body></html>`;
      await this.mail.sendSupportNotice(user.email, subject, html);
    }
  }

  // For the support-mode banner: this person's open session in the company.
  async current(caller: Caller, companyId: string) {
    const s = await activeSupportSession(this.prisma, caller.sub, companyId);
    if (!s) return null;
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
    return { ...s, companyName: company?.name ?? '' };
  }

  async end(caller: Caller, id: string) {
    const ended = await this.prisma.supportSession.updateMany({
      where: { id, userId: caller.sub, endedAt: null },
      data: { endedAt: new Date() },
    });
    if (ended.count === 0) throw new NotFoundException('No open support session');
    return { ended: true };
  }

  // Settings → Security: every session, with what was viewed and changed,
  // and every change to the permission.
  async history(companyId: string) {
    const [sessions, changes, requests, help] = await Promise.all([
      this.prisma.supportSession.findMany({ where: { companyId }, orderBy: { startedAt: 'desc' }, take: 200 }),
      this.prisma.supportAccessChange.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.listRequests(companyId),
      this.listHelp(companyId),
    ]);
    const counts = sessions.length
      ? await this.prisma.auditLog.groupBy({
        by: ['supportSessionId', 'action'],
        where: { supportSessionId: { in: sessions.map((s) => s.id) } },
        _count: { _all: true },
      })
      : [];
    const count = (id: string, pick: (action: string) => boolean) =>
      counts.filter((c) => c.supportSessionId === id && pick(c.action)).reduce((n, c) => n + c._count._all, 0);
    const now = Date.now();
    return {
      sessions: sessions.map((s) => ({
        id: s.id, userName: s.userName, userEmail: s.userEmail, reason: s.reason, kind: s.kind, level: s.level,
        startedAt: s.startedAt, expiresAt: s.expiresAt, endedAt: s.endedAt,
        open: !s.endedAt && s.expiresAt.getTime() > now,
        pagesViewed: count(s.id, (a) => a === 'VIEW'),
        changesMade: count(s.id, (a) => a !== 'VIEW'),
      })),
      changes,
      requests,
      help,
    };
  }

  // Each request made in one session, oldest first.
  async activity(companyId: string, sessionId: string) {
    const session = await this.prisma.supportSession.findFirst({ where: { id: sessionId, companyId }, select: { id: true } });
    if (!session) throw new NotFoundException('Support session not found');
    return this.prisma.auditLog.findMany({
      where: { supportSessionId: sessionId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, createdAt: true, action: true, module: true, method: true, path: true, entityId: true },
      take: 2000,
    });
  }
}
