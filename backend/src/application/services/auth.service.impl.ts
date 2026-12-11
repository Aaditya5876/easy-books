import { trialPlanFields } from '../../../core/utils/plan-limits';
import {
  Injectable,
  Inject,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { effectiveModules, hasModule, LoginDTO, RegisterDTO } from '@easy-books/shared';
import { IAuthService, AuthTokens } from '../../domain/services/auth.service';
import { IUserRepository, USER_REPOSITORY } from '../../domain/repositories';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { MailService } from './mail.service';
import { markSelfAttendance } from './self-attendance.util';
import { isCompanyAccessible } from '../../../core/modules/company-access';
import { assertNotLocked, recordFailedLogin, clearedLockout } from '../../../core/utils/login-lockout';

@Injectable()
export class AuthServiceImpl implements IAuthService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly userRepo: IUserRepository,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
  ) {}

  async register(dto: RegisterDTO): Promise<{ requiresVerification: true; email: string }> {
    const existing = await this.userRepo.findByEmail(dto.email);
    if (existing) {
      if (!existing.emailVerified) {
        // Resend OTP to unverified account
        const otp = this.generateOtp();
        const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
        await this.prisma.user.update({
          where: { id: existing.id },
          data: { verificationOtp: otp, otpExpiresAt },
        });
        await this.mailService.sendOtpVerification(existing.email, existing.name, otp);
        return { requiresVerification: true, email: existing.email };
      }
      throw new ConflictException('Email already registered');
    }

    const company = await this.prisma.company.create({
      data: {
        name: dto.companyName,
        businessType: dto.businessType,
        registrationNumber: dto.registrationNumber,
        defaultUnitType: dto.defaultUnitType,
        ...trialPlanFields(dto.businessType),
      },
    });

    const hashed = await bcrypt.hash(dto.password, 10);
    const otp = this.generateOtp();
    const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        password: hashed,
        name: dto.name,
        role: 'ADMIN',
        emailVerified: false,
        verificationOtp: otp,
        otpExpiresAt,
      },
    });

    await this.prisma.userCompany.create({
      data: { userId: user.id, companyId: company.id, isDefault: true },
    });

    await this.mailService.sendOtpVerification(user.email, user.name, otp);

    return { requiresVerification: true, email: user.email };
  }

  async verifyOtp(email: string, otp: string): Promise<AuthTokens> {
    const user = await this.userRepo.findByEmail(email);
    if (!user) throw new NotFoundException('User not found');
    if (user.emailVerified) throw new BadRequestException('Email already verified');
    if (!user.verificationOtp) throw new UnauthorizedException('Invalid verification code');
    const otpMatch =
      user.verificationOtp.length === otp.length &&
      crypto.timingSafeEqual(Buffer.from(user.verificationOtp), Buffer.from(otp));
    if (!otpMatch) throw new UnauthorizedException('Invalid verification code');
    if (!user.otpExpiresAt || new Date() > user.otpExpiresAt) {
      throw new UnauthorizedException('Verification code has expired');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true, verificationOtp: null, otpExpiresAt: null },
    });

    return this.issueTokens(user.id, user.email, user.role, user.staffTags);
  }

  async resendOtp(email: string): Promise<void> {
    const user = await this.userRepo.findByEmail(email);
    if (!user) throw new NotFoundException('User not found');
    if (user.emailVerified) throw new BadRequestException('Email already verified');

    const otp = this.generateOtp();
    const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { verificationOtp: otp, otpExpiresAt },
    });
    await this.mailService.sendOtpVerification(user.email, user.name, otp);
  }

  // Lockout is checked before the password so a locked account gives the same
  // answer whether or not the guess is right.
  private async verifyPassword(user: { id: string; password: string }, password: string) {
    const lock = await this.prisma.user.findUnique({ where: { id: user.id }, select: { lockedUntil: true } });
    assertNotLocked(lock);
    if (!(await bcrypt.compare(password, user.password))) {
      await recordFailedLogin(this.prisma.user, { id: user.id });
      throw new UnauthorizedException('Invalid credentials');
    }
  }

  async login(dto: LoginDTO): Promise<AuthTokens & { mustChangePassword: boolean }> {
    const user = await this.userRepo.findByEmail(dto.email);
    if (!user) throw new UnauthorizedException('Invalid credentials');

    await this.verifyPassword(user, dto.password);

    if (!user.emailVerified) {
      throw new UnauthorizedException('Please verify your email before logging in');
    }

    this.assertNotSuspended(user);
    await this.assertHasActiveCompany(user.id, user.role);

    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), ...clearedLockout } });

    const tokens = await this.issueTokens(user.id, user.email, user.role, user.staffTags);
    return { ...tokens, mustChangePassword: user.mustChangePassword };
  }

  // Login-page "quick attendance" — validates credentials exactly like login()
  // but never issues tokens/cookies, so the requester stays on the login page
  // instead of being signed into the full app. Scoped to the user's default
  // company (falls back to their first company) since they haven't picked an
  // active company yet at this point.
  async quickAttendance(email: string, password: string, action: 'IN' | 'OUT') {
    const user = await this.userRepo.findByEmail(email);
    if (!user) throw new UnauthorizedException('Invalid credentials');

    await this.verifyPassword(user, password);
    await this.prisma.user.update({ where: { id: user.id }, data: clearedLockout });

    if (!user.emailVerified) {
      throw new UnauthorizedException('Please verify your email before logging in');
    }

    this.assertNotSuspended(user);
    if (user.role === 'SUPER_ADMIN') {
      throw new BadRequestException('The platform owner account does not record attendance — use a staff login.');
    }
    await this.assertHasActiveCompany(user.id, user.role);

    const userCompany = await this.prisma.userCompany.findFirst({
      where: { userId: user.id },
      orderBy: { isDefault: 'desc' },
    });
    if (!userCompany) throw new BadRequestException('No company found for this account');

    // Same entitlement My Attendance enforces via @RequiresModule — this
    // public endpoint isn't behind ModuleAccessGuard, so check it here.
    const company = await this.prisma.company.findUnique({
      where: { id: userCompany.companyId },
      select: { enabledModules: true, businessType: true, planTier: true },
    });
    if (company && !hasModule(effectiveModules(company), 'HRMS_ATTENDANCE')) {
      throw new ForbiddenException("Staff attendance isn't included in your organization's plan.");
    }

    const record = await markSelfAttendance(this.prisma, userCompany.companyId, user.email, action);
    return { success: true, record };
  }

  // GeoInfosys's suspend switch (Company.isActive, set via SUPER_ADMIN-only
  // CompanyServiceImpl.setActive) and the automatic subscriptionExpiresAt gate
  // previously only blocked companyId-scoped API calls (CompanyAccessGuard) —
  // a suspended/expired client could still sign in and poke around. Blocks
  // sign-in outright once EVERY company this user belongs to fails
  // isCompanyAccessible; a user with at least one accessible company still
  // gets in (e.g. SUPER_ADMIN, who is never blocked, or someone belonging to
  // more than one company where only some are suspended/expired — those
  // others keep working normally, this only ever blocks sign-in entirely
  // when NONE of their companies are usable).
  private async assertHasActiveCompany(userId: string, role: string): Promise<void> {
    if (role === 'SUPER_ADMIN') return;
    const userCompanies = await this.prisma.userCompany.findMany({
      where: { userId },
      select: { company: { select: { isActive: true, subscriptionExpiresAt: true } } },
    });
    if (userCompanies.length > 0 && userCompanies.every((uc) => !isCompanyAccessible(uc.company))) {
      throw new ForbiddenException('This company has been deactivated. Contact GeoInfosys to reactivate it.');
    }
  }

  // Per-user suspend switch (User.isActive, set via ADMIN/SUPER_ADMIN-only
  // UserServiceImpl.setUserActive) — distinct from assertHasActiveCompany
  // above, which suspends every user of a company at once. SUPER_ADMIN is
  // never suspendable (setUserActive rejects it), so no bypass needed here.
  private assertNotSuspended(user: { isActive: boolean }): void {
    if (!user.isActive) {
      throw new ForbiddenException('This account has been suspended. Contact your administrator.');
    }
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const user = await this.userRepo.findById(userId);
    if (!user) throw new NotFoundException('User not found');

    const valid = await bcrypt.compare(currentPassword, user.password);
    if (!valid) throw new UnauthorizedException('Current password is incorrect');

    if (newPassword.length < 8) throw new BadRequestException('Password must be at least 8 characters');

    const hashed = await bcrypt.hash(newPassword, 10);
    await this.prisma.user.update({
      where: { id: userId },
      data: { password: hashed, mustChangePassword: false },
    });
  }

  async refresh(userId: string, refreshToken: string): Promise<AuthTokens> {
    const user = await this.userRepo.findById(userId);
    if (!user || !user.refreshToken) throw new UnauthorizedException('Access denied');

    const match = await bcrypt.compare(refreshToken, user.refreshToken);
    if (!match) throw new UnauthorizedException('Access denied');

    // Suspending a user or deactivating their company both null out
    // refreshToken (see setUserActive/resetPassword), which the check above
    // already catches. This re-check is for Company.isActive specifically —
    // that flip doesn't touch User rows, so without this a company deactivated
    // mid-session would only fully log its users out after the 7-day refresh
    // token expires instead of within the 15-minute access token window.
    this.assertNotSuspended(user);
    await this.assertHasActiveCompany(user.id, user.role);

    return this.issueTokens(user.id, user.email, user.role, user.staffTags);
  }

  async logout(userId: string): Promise<void> {
    await this.userRepo.updateRefreshToken(userId, null);
  }

  async me(userId: string) {
    const user = await this.userRepo.findById(userId);
    if (!user) throw new UnauthorizedException();

    const defaultUC = await this.prisma.userCompany.findFirst({
      where: { userId, isDefault: true },
      include: { company: true },
    });

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      staffTags: user.staffTags,
      mustChangePassword: user.mustChangePassword,
      defaultCompanyId: defaultUC?.company.id || null,
      // effectiveModules: the plan tier's features plus extras; null = no limit.
      defaultCompany: defaultUC?.company ? { ...defaultUC.company, effectiveModules: effectiveModules(defaultUC.company) } : null,
    };
  }

  private generateOtp(): string {
    return crypto.randomInt(100000, 1000000).toString(); // CSPRNG: Math.random() is predictable
  }

  private async issueTokens(userId: string, email: string, role: string, staffTags: string[] = []): Promise<AuthTokens> {
    const payload = { sub: userId, email, role, tags: staffTags };

    const accessToken = this.jwtService.sign(payload, {
      secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      expiresIn: this.config.get<string>('JWT_ACCESS_EXPIRES_IN', '15m') as JwtSignOptions['expiresIn'],
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: this.config.get<string>('JWT_REFRESH_SECRET'),
      expiresIn: this.config.get<string>('JWT_REFRESH_EXPIRES_IN', '7d') as JwtSignOptions['expiresIn'],
    });

    const hashedRefresh = await bcrypt.hash(refreshToken, 10);
    await this.userRepo.updateRefreshToken(userId, hashedRefresh);

    return { accessToken, refreshToken, userId };
  }
}
