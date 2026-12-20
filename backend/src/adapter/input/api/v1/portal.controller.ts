import {
  Controller, Post, Get, Patch, Body, Req, UseGuards, Query, Param,
  UploadedFile, UseInterceptors, BadRequestException, Res, Inject,
} from '@nestjs/common';
import { Response } from 'express';
import { PORTAL_COOKIE } from '../../../../modules/guards/portal.guard';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiConsumes } from '@nestjs/swagger';
import { Public } from '../../../../modules/decorators/public.decorator';
import { SkipPasswordCheck } from '../../../../modules/decorators/skip-password-check.decorator';
import { PortalService } from '../../../../application/services/portal.service';
import { PaymentService } from '../../../../application/services/payment.service';
import { PortalNotificationService } from '../../../../application/services/portal-notification.service';
import { PortalGuard } from '../../../../modules/guards/portal.guard';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresStaffTag } from '../../../../modules/decorators/requires-staff-tag.decorator';
import { saveUpload, extensionFilter } from './upload.util';
import { FILE_STORAGE, FileStorage } from '../../../../../core/storage/file-storage';

// The portal session lives in an HttpOnly cookie so page scripts (and any
// injected script) can never read the token; the browser also sends it on
// plain <img>/<a> file links. Flags match the staff cookies in auth.controller.ts.
const portalCookieOptions = () => ({
  httpOnly: true,
  // Vercel doesn't set NODE_ENV=production at runtime, but is always HTTPS.
  secure: process.env.NODE_ENV === 'production' || !!process.env.VERCEL,
  sameSite: 'strict' as const,
  path: '/',
});
function setPortalCookie(res: Response, token: string) {
  res.cookie(PORTAL_COOKIE, token, { ...portalCookieOptions(), maxAge: 7 * 24 * 60 * 60 * 1000 });
}

const PROOF_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
const MAX_PROOF_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

@ApiTags('Portal')
@Controller('api/v1/portal')
export class PortalController {
  constructor(
    private readonly portalService: PortalService,
    private readonly paymentService: PaymentService,
    private readonly portalNotifications: PortalNotificationService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  @Public()
  @Post('login')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async login(@Body() body: { phone: string; password: string }, @Res({ passthrough: true }) res: Response) {
    const { token, ...session } = await this.portalService.login(body.phone, body.password);
    setPortalCookie(res, token);
    return session;
  }

  // Not @Public() — requires a staff login. Explicitly role-gated: setting a
  // student's portal password is an administrative action, not something
  // every staff role (e.g. TEACHER, plain STAFF) should be able to do — a
  // STAFF member tagged FRONT_OFFICE (admissions/front-desk) is the exception.
  @Roles('ADMIN', 'ACCOUNTANT', 'STAFF')
  @RequiresStaffTag('FRONT_OFFICE')
  @Post('set-password')
  setPassword(@Body() body: { studentId: string; phone: string; password: string; companyId: string }) {
    return this.portalService.setPortalPassword(body.studentId, body.phone, body.password, body.companyId);
  }

  // Provisions every active student in the school that doesn't already have
  // a portal account — one call instead of the "Set Portal Access" dialog
  // repeated per student. Sends each guardian their phone+password by SMS.
  @Roles('ADMIN', 'ACCOUNTANT', 'STAFF')
  @RequiresStaffTag('FRONT_OFFICE')
  @Post('bulk-set-access')
  bulkSetAccess(@Body() body: { companyId: string; classId?: string }) {
    return this.portalService.bulkSetPortalAccess(body.companyId, body.classId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @SkipPasswordCheck()
  @Get('me')
  me(@Req() req: any) {
    return this.portalService.getMyStudent(req.portalUser.studentId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @SkipPasswordCheck()
  @Post('logout')
  logout(@Req() req: any, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(PORTAL_COOKIE, portalCookieOptions());
    return this.portalService.logout(req.portalUser.studentId);
  }

  // Self-service password change — exempted from the mustChangePassword gate
  // since it's the one thing a pending account is allowed to do.
  @Public()
  @UseGuards(PortalGuard)
  @SkipPasswordCheck()
  @Patch('change-password')
  async changePassword(@Req() req: any, @Body() body: { currentPassword: string; newPassword: string }, @Res({ passthrough: true }) res: Response) {
    const { token } = await this.portalService.changePassword(req.portalUser, body.currentPassword, body.newPassword);
    setPortalCookie(res, token);
    return { success: true };
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('attendance')
  attendance(@Req() req: any) {
    return this.portalService.getAttendance(req.portalUser.studentId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('fees')
  fees(@Req() req: any) {
    return this.portalService.getFees(req.portalUser.studentId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('payment-qr-codes')
  paymentQrCodes(@Req() req: any) {
    return this.portalService.getPaymentQrCodes(req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('fees/:invoiceId/receipt')
  feeReceipt(@Param('invoiceId') invoiceId: string, @Req() req: any) {
    return this.portalService.getFeeReceipt(invoiceId, req.portalUser.studentId, req.portalUser.companyId);
  }

  // Screenshot upload for payment proof — portal users can't call the
  // staff-only /api/v1/upload endpoint, so this is a scoped equivalent:
  // images only, smaller size limit, same storage/URL shape.
  @Public()
  @UseGuards(PortalGuard)
  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', {
    limits: { fileSize: MAX_PROOF_FILE_SIZE },
    fileFilter: extensionFilter(PROOF_IMAGE_EXTENSIONS),
  }))
  uploadProof(@UploadedFile() file: any, @Req() req: any) {
    if (!file) throw new BadRequestException('No file provided');
    return saveUpload(this.storage, file, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Post('fees/:invoiceId/payment-proof')
  submitPaymentProof(
    @Param('invoiceId') invoiceId: string,
    @Req() req: any,
    @Body() body: { amount: number; method?: string; bankAccountId?: string; proofScreenshotUrl: string; notes?: string },
  ) {
    return this.portalService.submitPaymentProof(invoiceId, req.portalUser.studentId, req.portalUser.companyId, body);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('results')
  results(@Req() req: any) {
    return this.portalService.getResults(req.portalUser.studentId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('homework')
  homework(@Req() req: any, @Query('classId') classId?: string) {
    return this.portalService.getHomework(classId || req.portalUser.classId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('notices')
  notices(@Req() req: any) {
    return this.portalService.getNotices(req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('timetable')
  timetable(@Req() req: any, @Query('classId') classId?: string) {
    return this.portalService.getTimetable(classId || req.portalUser.classId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('study-materials')
  studyMaterials(@Req() req: any, @Query('classId') classId?: string, @Query('subjectId') subjectId?: string) {
    return this.portalService.getStudyMaterials(classId || req.portalUser.classId, req.portalUser.companyId, subjectId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('exam-schedule')
  examSchedule(@Req() req: any, @Query('classId') classId?: string) {
    return this.portalService.getExamSchedule(classId || req.portalUser.classId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('events')
  events(@Req() req: any) {
    return this.portalService.getEvents(req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('notifications')
  notifications(@Req() req: any) {
    return this.portalNotifications.listForStudent(req.portalUser.studentId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Get('notifications/unread-count')
  notificationsUnreadCount(@Req() req: any) {
    return this.portalNotifications.getUnreadCount(req.portalUser.studentId, req.portalUser.companyId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Patch('notifications/:id/read')
  markNotificationRead(@Param('id') id: string, @Req() req: any) {
    return this.portalNotifications.markRead(id, req.portalUser.studentId);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Patch('notifications/mark-all-read')
  markAllNotificationsRead(@Req() req: any) {
    return this.portalNotifications.markAllRead(req.portalUser.studentId, req.portalUser.companyId);
  }

  // ── Payment — eSewa / Khalti ──────────────────────────────────────────────
  // The verify routes are declared before the :invoiceId routes — Express
  // matches in order, and "verify" would otherwise be taken as an invoice id.

  @Public()
  @UseGuards(PortalGuard)
  @Get('payment-gateways')
  paymentGateways(@Req() req: any) {
    return this.paymentService.enabledGateways(req.portalUser?.companyId);
  }

  // Called after the gateway redirects back. Public (no portal token needed):
  // the signed callback / pidx is checked against our own PaymentIntent and the
  // gateway itself, never against ids the browser sends.
  @Public()
  @Post('pay/esewa/verify')
  verifyEsewa(@Body() body: { data: string }) {
    return this.paymentService.verifyEsewa(body.data);
  }

  @Public()
  @Post('pay/khalti/verify')
  verifyKhalti(@Body() body: { pidx: string }) {
    return this.paymentService.verifyKhalti(body.pidx);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Post('pay/esewa/:invoiceId')
  initiateEsewa(@Param('invoiceId') invoiceId: string, @Req() req: any) {
    return this.paymentService.initiateEsewa(invoiceId, req.portalUser, req.headers.origin);
  }

  @Public()
  @UseGuards(PortalGuard)
  @Post('pay/khalti/:invoiceId')
  initiateKhalti(@Param('invoiceId') invoiceId: string, @Req() req: any) {
    return this.paymentService.initiateKhalti(invoiceId, req.portalUser, req.headers.origin);
  }
}
