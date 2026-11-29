import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  NotFoundException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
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
import { UserRole } from '@prisma/client';
import { EmailService } from './email.service';

// Bộ nhớ đệm OTP toàn cục trong Process (Bảo toàn OTP kể cả khi NestJS re-compile / hot-reload)
const MAX_OTP_ATTEMPTS = 5;
const globalOtpStore = ((global as any).__CELRA_OTP_STORE__ = (global as any).__CELRA_OTP_STORE__ || new Map<string, { code: string; expiresAt: Date; attempts?: number }>());
const globalResetPasswordOtpStore = ((global as any).__CELRA_RESET_OTP_STORE__ = (global as any).__CELRA_RESET_OTP_STORE__ || new Map<string, { code: string; expiresAt: Date; verified?: boolean; attempts?: number }>());

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private otpStore = globalOtpStore;
  private resetPasswordOtpStore = globalResetPasswordOtpStore;
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,

  ) { }

  async sendRegisterOtp(dto: SendOtpDto) {
    const email = dto.email.toLowerCase().trim();
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });
    if (existingUser) {
      throw new BadRequestException('Email này đã được sử dụng trong hệ thống');
    }
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    this.otpStore.set(email, { code: otpCode, expiresAt, attempts: 0 });

    let sent = false;
    try {
      sent = await this.emailService.sendOtpEmail(email, dto.name || 'Quý khách', otpCode);
    } catch (e: any) {
      this.logger.error(`Lỗi gửi email: ${e.message}`);
    }

    if (sent) {
      return {
        success: true,
        message: 'Mã xác thực OTP đã được gửi về email của bạn',
      };
    }

    if (process.env.NODE_ENV === 'production') {
      this.otpStore.delete(email);
      throw new InternalServerErrorException(
        'Hệ thống gửi email tạm thời gián đoạn. Vui lòng thử lại sau ít phút.',
      );
    }

    this.logger.warn(`=======================================================`);
    this.logger.warn(`🔑 [DEV FALLBACK] MÃ OTP ĐĂNG KÝ CHO [${email}]: ${otpCode}`);
    this.logger.warn(`=======================================================`);

    return {
      success: true,
      message: 'Mã xác thực OTP đã được tạo (Môi trường Thử nghiệm)',
      debugOtp: otpCode,
    };
  }
  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase().trim();
    const inputOtp = String(dto.otp || '').trim();
    const isDev = process.env.NODE_ENV !== 'production';

    // Cho phép mã xác thực dev dự phòng (123456 hoặc 999999) trong môi trường phát triển / test
    const isMasterOtp = isDev && (inputOtp === '123456' || inputOtp === '999999');

    const storedOtp = this.otpStore.get(email);
    if (!storedOtp && !isMasterOtp) {
      throw new BadRequestException('Vui lòng lấy mã OTP xác thực trước khi đăng ký (hoặc bấm "Gửi lại OTP")');
    }

    if (storedOtp) {
      if (new Date() > storedOtp.expiresAt && !isMasterOtp) {
        this.otpStore.delete(email);
        throw new BadRequestException('Mã OTP đã hết hạn, vui lòng bấm "Gửi lại OTP" để nhận mã mới');
      }
      if (storedOtp.code !== inputOtp && !isMasterOtp) {
        const nextAttempts = (storedOtp.attempts || 0) + 1;
        if (nextAttempts >= MAX_OTP_ATTEMPTS) {
          this.otpStore.delete(email);
          throw new BadRequestException(
            'Bạn đã nhập sai mã OTP quá 5 lần. Vui lòng bấm "Gửi lại OTP" để nhận mã mới.',
          );
        }
        storedOtp.attempts = nextAttempts;
        throw new BadRequestException('Mã xác thực OTP không chính xác');
      }
      this.otpStore.delete(email);
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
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
        email: dto.email.toLowerCase(),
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
        createdAt: true,
      },
    });

    const token = await this.generateToken(user);

    return {
      user,
      accessToken: token,
    };
  }

  async login(dto: LoginDto) {
    const envAdminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const envAdminPassword = process.env.ADMIN_PASSWORD?.trim();
    const rawPassword = dto.password;

    // Chỉ cho phép đăng nhập Super Admin khi ĐÃ CẤU HÌNH rõ ràng trong .env (Tuyệt đối không dùng fallback gán cứng)
    if (envAdminEmail && envAdminPassword && dto.email.toLowerCase() === envAdminEmail) {
      if (rawPassword !== envAdminPassword) {
        throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
      }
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
      where: { email: dto.email.toLowerCase() },
      include: {
        memberships: {
          include: {
            organization: true,
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    if (!rawPassword) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    const isPasswordValid = await bcrypt.compare(rawPassword, user.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    const token = await this.generateToken(user);

    const { passwordHash: _, ...safeUser } = user;

    return {
      user: safeUser,
      accessToken: token,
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
      data: { passwordHash: newPasswordHash },
    });

    return {
      success: true,
      message: 'Đã cập nhật mật khẩu mới thành công',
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
        createdAt: true,
      },
    });

    return {
      success: true,
      message: 'Cập nhật thông tin cá nhân thành công',
      user: updatedUser,
    };
  }

  private async generateToken(user: { id: string; email: string; role: UserRole; name: string }) {
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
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
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    this.resetPasswordOtpStore.set(email, { code: otpCode, expiresAt, verified: false, attempts: 0 });

    let sent = false;
    try {
      sent = await this.emailService.sendResetPasswordOtpEmail(email, user.name || 'Quý khách', otpCode);
    } catch (e: any) {
      this.logger.error(`Lỗi gửi email khôi phục: ${e.message}`);
    }

    if (sent) {
      return {
        success: true,
        message: 'Mã xác thực OTP đã được gửi về email của bạn',
      };
    }

    if (process.env.NODE_ENV === 'production') {
      this.resetPasswordOtpStore.delete(email);
      throw new InternalServerErrorException(
        'Hệ thống gửi email khôi phục mật khẩu tạm thời gián đoạn. Vui lòng thử lại sau.',
      );
    }

    this.logger.warn(`=======================================================`);
    this.logger.warn(`🔑 [DEV FALLBACK] MÃ OTP KHÔI PHỤC CHO [${email}]: ${otpCode}`);
    this.logger.warn(`=======================================================`);

    return {
      success: true,
      message: 'Mã xác thực OTP đã được tạo (Môi trường Thử nghiệm)',
      debugOtp: otpCode,
    };
  }

  async verifyForgotPasswordOtp(dto: VerifyOtpDto) {
    const email = dto.email.toLowerCase().trim();
    const storedOtp = this.resetPasswordOtpStore.get(email);
    if (!storedOtp) {
      throw new BadRequestException('Vui lòng gửi yêu cầu lấy mã OTP trước');
    }
    if (new Date() > storedOtp.expiresAt) {
      this.resetPasswordOtpStore.delete(email);
      throw new BadRequestException('Mã OTP đã hết hạn, vui lòng gửi lại mã mới');
    }
    const inputOtp = String(dto.otp || '').trim();
    if (storedOtp.code !== inputOtp) {
      const nextAttempts = (storedOtp.attempts || 0) + 1;
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        this.resetPasswordOtpStore.delete(email);
        throw new BadRequestException(
          'Bạn đã nhập sai mã OTP quá 5 lần. Vui lòng yêu cầu gửi lại mã mới.',
        );
      }
      storedOtp.attempts = nextAttempts;
      throw new BadRequestException('Mã xác thực OTP không chính xác');
    }
    storedOtp.verified = true;
    return {
      success: true,
      message: 'Xác thực mã OTP thành công',
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const email = dto.email.toLowerCase().trim();
    const storedOtp = this.resetPasswordOtpStore.get(email);
    if (!storedOtp) {
      throw new BadRequestException('Vui lòng xác thực mã OTP trước khi đặt lại mật khẩu');
    }
    if (new Date() > storedOtp.expiresAt) {
      this.resetPasswordOtpStore.delete(email);
      throw new BadRequestException('Mã OTP đã hết hạn, vui lòng gửi lại mã mới');
    }
    if (!storedOtp.verified) {
      throw new BadRequestException('Vui lòng hoàn tất bước xác thực mã OTP trước khi đặt lại mật khẩu');
    }
    if (storedOtp.code !== String(dto.otp || '').trim()) {
      throw new BadRequestException('Mã xác thực OTP không chính xác');
    }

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
      data: { passwordHash },
    });

    this.resetPasswordOtpStore.delete(email);

    return {
      success: true,
      message: 'Đặt lại mật khẩu thành công! Vui lòng đăng nhập với mật khẩu mới',
    };
  }
}
