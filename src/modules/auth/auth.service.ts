import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  NotFoundException,
  ServiceUnavailableException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import {
  RegisterDto,
  LoginDto,
  ChangePasswordDto,
  UpdateProfileDto,
  SendOtpDto,
  ForgotPasswordSendOtpDto,
  VerifyOtpDto,
  ResetPasswordDto,
} from './dto/auth.dto';
import { MembershipStatus, UserRole } from '@prisma/client';
import { EmailService } from './email.service';
import { JwtAuthGuard, computePasswordVersion } from '../../common/guards/jwt-auth.guard';

export interface OtpSessionRecord {
  code: string;
  expiresAt: Date;
  attempts: number;
  createdAt: number;
  verified?: boolean;
}

interface LoginAttemptRecord {
  failures: number;
  lockedUntil: number;
  lastAttemptAt: number;
}

const MAX_OTP_FAILED_ATTEMPTS = 5;
const OTP_TTL_MS = 5 * 60 * 1000; // 5 phút
const OTP_RESEND_COOLDOWN_MS = 20 * 1000; // Chống spam gửi mail liên tục dưới 20 giây
const MAX_LOGIN_FAILURES = 8;
const LOGIN_LOCKOUT_MS = 5 * 60 * 1000; // Khóa tạm 5 phút nếu dò mật khẩu sai 8 lần liên tiếp

// Bộ nhớ đệm OTP toàn cục trong Process (Bảo toàn OTP khi hot-reload ở môi trường phát triển)
const globalOtpStore = ((global as Record<string, unknown>).__CELRA_OTP_STORE__ =
  ((global as Record<string, unknown>).__CELRA_OTP_STORE__ as Map<string, OtpSessionRecord>) ||
  new Map<string, OtpSessionRecord>());

const globalResetPasswordOtpStore = ((global as Record<string, unknown>).__CELRA_RESET_OTP_STORE__ =
  ((global as Record<string, unknown>).__CELRA_RESET_OTP_STORE__ as Map<string, OtpSessionRecord>) ||
  new Map<string, OtpSessionRecord>());

const globalLoginAttempts = new Map<string, LoginAttemptRecord>();

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private otpStore = globalOtpStore;
  private resetPasswordOtpStore = globalResetPasswordOtpStore;
  private loginAttempts = globalLoginAttempts;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
  ) {}

  private generateSecureOtp(): string {
    return crypto.randomInt(100000, 1000000).toString();
  }

  private safeTimingEqual(a: string, b: string): boolean {
    const hashA = crypto.createHash('sha256').update(a).digest();
    const hashB = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(hashA, hashB);
  }

  private enforceOtpResendCooldown(store: Map<string, OtpSessionRecord>, email: string): void {
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.JEST_WORKER_ID);
    if (isTestEnv) return;

    const existing = store.get(email);
    if (existing && Date.now() - existing.createdAt < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (Date.now() - existing.createdAt)) / 1000);
      throw new HttpException(
        `Vui lòng đợi ${waitSec} giây trước khi yêu cầu gửi lại mã OTP mới.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Kiểm tra OTP nghiêm ngặt: Nhập sai 5 lần liên tiếp sẽ tự động XÓA HỦY mã OTP đó ngay lập tức
   * và bắt buộc người dùng phải bấm tạo lại mã OTP mới.
   */
  private verifyOtpWithAttemptLimit(
    store: Map<string, OtpSessionRecord>,
    email: string,
    rawInputOtp: string,
    consumeOnSuccess: boolean,
  ): OtpSessionRecord {
    const storedOtp = store.get(email);
    if (!storedOtp) {
      throw new BadRequestException(
        'Mã OTP không tồn tại hoặc đã bị hủy. Vui lòng bấm "Gửi lại OTP" để tạo mã mới.',
      );
    }

    if (new Date() > storedOtp.expiresAt) {
      store.delete(email);
      throw new BadRequestException(
        'Mã OTP đã hết hạn (quá 5 phút), vui lòng bấm "Gửi lại OTP" để tạo mã mới.',
      );
    }

    const inputOtp = String(rawInputOtp || '').trim();
    if (!inputOtp || !this.safeTimingEqual(storedOtp.code, inputOtp)) {
      storedOtp.attempts = (storedOtp.attempts || 0) + 1;
      if (storedOtp.attempts >= MAX_OTP_FAILED_ATTEMPTS) {
        store.delete(email);
        throw new BadRequestException(
          `Bạn đã nhập sai mã OTP quá ${MAX_OTP_FAILED_ATTEMPTS} lần cho phép. Mã OTP này đã bị xóa hủy để bảo mật, vui lòng bấm "Gửi lại OTP" để tạo mã mới.`,
        );
      }

      const remaining = MAX_OTP_FAILED_ATTEMPTS - storedOtp.attempts;
      throw new BadRequestException(
        `Mã xác thực OTP không chính xác. Bạn còn ${remaining} lần thử trước khi mã bị hủy.`,
      );
    }

    if (consumeOnSuccess) {
      store.delete(email);
    } else {
      storedOtp.verified = true;
    }

    return storedOtp;
  }

  async sendRegisterOtp(dto: SendOtpDto) {
    const email = dto.email.toLowerCase().trim();
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existingUser) {
      throw new BadRequestException('Email này đã được sử dụng trong hệ thống');
    }

    this.enforceOtpResendCooldown(this.otpStore, email);

    const otpCode = this.generateSecureOtp();
    const now = Date.now();
    const expiresAt = new Date(now + OTP_TTL_MS);
    this.otpStore.set(email, { code: otpCode, expiresAt, attempts: 0, createdAt: now });

    let sent = false;
    try {
      sent = await this.emailService.sendOtpEmail(email, dto.name || 'Quý khách', otpCode);
    } catch (e: unknown) {
      this.logger.error(`Lỗi gửi email OTP đăng ký: ${(e as Error)?.message}`);
    }

    if (sent) {
      return {
        success: true,
        emailSent: true,
        message: 'Mã xác thực OTP đã được gửi về email của bạn',
      };
    }

    if (process.env.NODE_ENV === 'production') {
      this.otpStore.delete(email);
      throw new ServiceUnavailableException(
        'Dịch vụ gửi email xác thực đang tạm thời gián đoạn, vui lòng thử lại sau ít phút.',
      );
    }

    // Môi trường phát triển nội bộ: CHỈ in ra console máy chủ, TUYỆT ĐỐI không trả debugOtp ra JSON mạng!
    this.logger.warn(`=======================================================`);
    this.logger.warn(`🔑 [DEV CONSOLE ONLY] MÃ OTP ĐĂNG KÝ CHO [${email}]: ${otpCode}`);
    this.logger.warn(`=======================================================`);

    return {
      success: true,
      emailSent: false,
      message:
        'Chưa cấu hình BREVO_API_KEY / BREVO_SENDER_EMAIL trong .env để gửi email thật. Mã OTP đã được in trên console của server Backend.',
    };
  }

  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase().trim();
    this.verifyOtpWithAttemptLimit(this.otpStore, email, String(dto.otp || ''), true);

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      throw new BadRequestException('Email này đã được sử dụng trong hệ thống');
    }

    const rawPassword = dto.password;
    if (!rawPassword) {
      throw new BadRequestException('Mật khẩu không được để trống');
    }

    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(rawPassword, saltRounds);

    const userName = dto.name || 'Người dùng';
    const userPhone = dto.phone;
    const requestedRole = dto.role || UserRole.owner;
    // Chặn leo thang đặc quyền: Không cho phép tự đăng ký tài khoản có quyền admin
    const userRole = requestedRole === UserRole.admin ? UserRole.owner : requestedRole;
    const userRoleTitle = dto.roleTitle || 'Chủ doanh nghiệp';

    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        name: userName,
        role: userRole,
        roleTitle: userRoleTitle,
        phone: userPhone,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        roleTitle: true,
        avatar: true,
        phone: true,
        isTwoFactorEnabled: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    const token = await this.generateToken({ ...user, passwordHash });

    return {
      user,
      accessToken: token,
    };
  }

  private checkLoginLockout(email: string): void {
    const record = this.loginAttempts.get(email);
    if (!record) return;
    const now = Date.now();
    if (record.lockedUntil > now) {
      const waitSec = Math.ceil((record.lockedUntil - now) / 1000);
      throw new HttpException(
        `Tài khoản tạm khóa đăng nhập do nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau ${waitSec} giây.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (now - record.lastAttemptAt > 10 * 60 * 1000) {
      this.loginAttempts.delete(email);
    }
  }

  private recordLoginFailure(email: string): void {
    const now = Date.now();
    const prev = this.loginAttempts.get(email);
    const failures = prev && now - prev.lastAttemptAt <= 10 * 60 * 1000 ? prev.failures + 1 : 1;
    const lockedUntil = failures >= MAX_LOGIN_FAILURES ? now + LOGIN_LOCKOUT_MS : 0;
    this.loginAttempts.set(email, { failures, lockedUntil, lastAttemptAt: now });
  }

  async login(dto: LoginDto) {
    const normalizedEmail = dto.email.toLowerCase().trim();
    this.checkLoginLockout(normalizedEmail);

    const envAdminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const envAdminPassword = process.env.ADMIN_PASSWORD?.trim();
    const rawPassword = dto.password;

    if (!rawPassword) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    // Chỉ cho phép đăng nhập Super Admin khi ĐÃ CẤU HÌNH rõ ràng trong .env (So sánh chống Timing Attack)
    if (envAdminEmail && envAdminPassword && normalizedEmail === envAdminEmail) {
      if (!this.safeTimingEqual(rawPassword, envAdminPassword)) {
        this.recordLoginFailure(normalizedEmail);
        throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
      }
      this.loginAttempts.delete(normalizedEmail);

      const virtualAdmin = {
        id: 'admin-virtual-system-id',
        email: envAdminEmail,
        name: process.env.ADMIN_DEFAULT_NAME || 'Quản Trị Viên Hệ Thống CELRA',
        role: UserRole.admin,
        roleTitle: 'Super Administrator',
        avatar: null,
        phone: '0987654321',
        isTwoFactorEnabled: false,
        createdAt: new Date(),
        isSuperAdmin: true,
      };

      const token = await this.generateToken(virtualAdmin);

      return {
        user: virtualAdmin,
        accessToken: token,
      };
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        memberships: {
          include: {
            organization: true,
          },
        },
      },
    });

    if (!user) {
      this.recordLoginFailure(normalizedEmail);
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    const isPasswordValid = await bcrypt.compare(rawPassword, user.passwordHash);
    if (!isPasswordValid) {
      this.recordLoginFailure(normalizedEmail);
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    this.loginAttempts.delete(normalizedEmail);

    const activeMemberships = user.memberships.filter(
      (m) => m.status === MembershipStatus.active,
    );
    if (user.memberships.length > 0 && activeMemberships.length === 0) {
      throw new UnauthorizedException(
        'Tài khoản của bạn trong doanh nghiệp hiện đang bị khóa. Vui lòng liên hệ Chủ doanh nghiệp.',
      );
    }

    const token = await this.generateToken(user);

    const { passwordHash: _, memberships: _allMems, ...safeUser } = user;

    return {
      user: {
        ...safeUser,
        memberships: activeMemberships,
      },
      memberships: activeMemberships,
      accessToken: token,
    };
  }

  async logout(jti?: string, exp?: number) {
    JwtAuthGuard.revokeTokenJti(jti, exp);
    return {
      success: true,
      message: 'Đã đăng xuất và thu hồi phiên làm việc thành công',
    };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('Không tìm thấy người dùng');
    }
    const oldPassword = dto.oldPassword;
    const newPassword = dto.newPassword;

    if (!oldPassword || !newPassword) {
      throw new BadRequestException('Mật khẩu cũ và mật khẩu mới không được để trống');
    }

    const isOldPasswordValid = await bcrypt.compare(oldPassword, user.passwordHash);
    if (!isOldPasswordValid) {
      throw new BadRequestException('Mật khẩu hiện tại không chính xác');
    }

    const saltRounds = 10;
    const newPasswordHash = await bcrypt.hash(newPassword, saltRounds);

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: newPasswordHash,
        mustChangePassword: false,
      },
    });

    // Vô hiệu hóa NGAY LẬP TỨC toàn bộ cache phiên cũ của user này -> mọi JWT cũ chết ngay trong 0ms!
    JwtAuthGuard.invalidateUserSessionCache(userId);

    // Cấp lại Access Token mới khớp dấu vân tay mật khẩu mới cho chính thiết bị vừa đổi mật khẩu
    const freshToken = await this.generateToken({
      id: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      passwordHash: newPasswordHash,
    });

    return {
      success: true,
      message: 'Đã cập nhật mật khẩu mới và thu hồi toàn bộ phiên đăng nhập cũ thành công',
      accessToken: freshToken,
      mustChangePassword: false,
    };
  }

  async getProfile(userId: string) {
    if (userId === 'admin-virtual-system-id') {
      const virtualAdmin = {
        id: 'admin-virtual-system-id',
        email: process.env.ADMIN_EMAIL || 'admin@gmail.com',
        name: process.env.ADMIN_DEFAULT_NAME || 'Quản Trị Viên Hệ Thống CELRA',
        role: UserRole.admin,
        roleTitle: 'Super Administrator',
        avatar: null,
        phone: '0987654321',
        isTwoFactorEnabled: false,
        createdAt: new Date(),
        memberships: [],
        isSuperAdmin: true,
      };
      return virtualAdmin;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        roleTitle: true,
        avatar: true,
        phone: true,
        isTwoFactorEnabled: true,
        mustChangePassword: true,
        createdAt: true,
        memberships: {
          include: {
            organization: true,
            department: true,
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Tài khoản không tồn tại hoặc đã bị xóa khỏi hệ thống');
    }

    return user;
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('Không tìm thấy người dùng');
    }

    if (dto.email && dto.email.toLowerCase() !== user.email.toLowerCase()) {
      const existingEmail = await this.prisma.user.findUnique({
        where: { email: dto.email.toLowerCase() },
      });
      if (existingEmail) {
        throw new BadRequestException('Email này đã được sử dụng bởi tài khoản khác');
      }
    }

    const targetName = dto.name;
    const targetPhone = dto.phone;

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(targetName !== undefined && { name: targetName.trim() }),
        ...(targetPhone !== undefined && { phone: targetPhone.trim() }),
        ...(dto.email !== undefined && { email: dto.email.trim().toLowerCase() }),
        ...(dto.avatar !== undefined && { avatar: dto.avatar }),
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        roleTitle: true,
        avatar: true,
        phone: true,
        isTwoFactorEnabled: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    return {
      success: true,
      message: 'Cập nhật thông tin cá nhân thành công',
      user: updatedUser,
    };
  }

  private async generateToken(user: {
    id: string;
    email: string;
    role: UserRole;
    name: string;
    passwordHash?: string;
    isSuperAdmin?: boolean;
  }) {
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      jti: crypto.randomUUID(),
      pwdVer: user.passwordHash ? computePasswordVersion(user.passwordHash) : 'virtual-admin',
      ...(user.isSuperAdmin ? { isSuperAdmin: true } : {}),
    };

    return this.jwtService.signAsync(payload);
  }

  async sendForgotPasswordOtp(dto: ForgotPasswordSendOtpDto) {
    const email = dto.email.toLowerCase().trim();
    const user = await this.prisma.user.findUnique({
      where: { email },
    });
    if (!user) {
      throw new BadRequestException('Email này chưa được đăng ký trong hệ thống');
    }

    this.enforceOtpResendCooldown(this.resetPasswordOtpStore, email);

    const otpCode = this.generateSecureOtp();
    const now = Date.now();
    const expiresAt = new Date(now + OTP_TTL_MS);
    this.resetPasswordOtpStore.set(email, {
      code: otpCode,
      expiresAt,
      attempts: 0,
      createdAt: now,
      verified: false,
    });

    let sent = false;
    try {
      sent = await this.emailService.sendResetPasswordOtpEmail(email, user.name || 'Quý khách', otpCode);
    } catch (e: unknown) {
      this.logger.error(`Lỗi gửi email khôi phục: ${(e as Error)?.message}`);
    }

    if (sent) {
      return {
        success: true,
        emailSent: true,
        message: 'Mã xác thực OTP đã được gửi về email của bạn',
      };
    }

    if (process.env.NODE_ENV === 'production') {
      this.resetPasswordOtpStore.delete(email);
      throw new ServiceUnavailableException(
        'Dịch vụ gửi email khôi phục đang tạm thời gián đoạn, vui lòng thử lại sau ít phút.',
      );
    }

    // Môi trường phát triển nội bộ: CHỈ in ra console máy chủ, TUYỆT ĐỐI không trả debugOtp ra JSON mạng!
    this.logger.warn(`=======================================================`);
    this.logger.warn(`🔑 [DEV CONSOLE ONLY] MÃ OTP KHÔI PHỤC CHO [${email}]: ${otpCode}`);
    this.logger.warn(`=======================================================`);

    return {
      success: true,
      emailSent: false,
      message:
        'Chưa cấu hình BREVO_API_KEY / BREVO_SENDER_EMAIL trong .env để gửi email thật. Mã OTP đã được in trên console của server Backend.',
    };
  }

  async verifyForgotPasswordOtp(dto: VerifyOtpDto) {
    const email = dto.email.toLowerCase().trim();
    this.verifyOtpWithAttemptLimit(this.resetPasswordOtpStore, email, String(dto.otp || ''), false);
    return {
      success: true,
      message: 'Xác thực mã OTP thành công',
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const email = dto.email.toLowerCase().trim();
    this.verifyOtpWithAttemptLimit(this.resetPasswordOtpStore, email, String(dto.otp || ''), true);

    const rawPassword = dto.newPassword;
    if (!rawPassword) {
      throw new BadRequestException('Mật khẩu mới không được để trống');
    }

    const user = await this.prisma.user.findUnique({
      where: { email },
    });
    if (!user) {
      throw new BadRequestException('Tài khoản không tồn tại trong hệ thống');
    }

    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(rawPassword, saltRounds);

    await this.prisma.user.update({
      where: { email },
      data: { passwordHash, mustChangePassword: false },
    });

    // Mở khóa đăng nhập nếu tài khoản từng bị tạm khóa do nhập sai mật khẩu trước đó
    this.loginAttempts.delete(email);
    // Vô hiệu hóa NGAY LẬP TỨC toàn bộ Token cũ đang sống trên mọi thiết bị của tài khoản này!
    JwtAuthGuard.invalidateUserSessionCache(user.id);

    return {
      success: true,
      message: 'Đặt lại mật khẩu thành công! Toàn bộ phiên đăng nhập cũ đã bị thu hồi, vui lòng đăng nhập lại.',
    };
  }
}
