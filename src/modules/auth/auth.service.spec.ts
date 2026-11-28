import { BadRequestException, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import * as bcrypt from 'bcrypt';
import { UserRole } from '@prisma/client';
import { AuthService, OtpSessionRecord } from './auth.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

describe('Layer 4 Auth Security: 5-Attempt OTP Auto-Destruct & Instant JWT Revocation', () => {
  const jwtService = new JwtService({
    secret: 'unit-test-strong-jwt-secret-key-2026-celra',
    signOptions: { expiresIn: '7d' },
  });

  const createMockHttpContext = (token: string): ExecutionContext => {
    const req: Record<string, unknown> = {
      headers: { authorization: `Bearer ${token}` },
    };
    return {
      switchToHttp: () => ({
        getRequest: () => req,
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;
  };

  beforeEach(() => {
    const regStore = (global as Record<string, unknown>).__CELRA_OTP_STORE__ as Map<string, OtpSessionRecord> | undefined;
    const resetStore = (global as Record<string, unknown>).__CELRA_RESET_OTP_STORE__ as Map<string, OtpSessionRecord> | undefined;
    regStore?.clear();
    resetStore?.clear();
    JwtAuthGuard.invalidateUserSessionCache('user-sec-1');
  });

  it('KHÔNG lộ debugOtp ra JSON response khi gửi mail lỗi và từ chối mã Master OTP 123456', async () => {
    const mockPrisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };
    const mockEmail = {
      sendOtpEmail: jest.fn().mockResolvedValue(false),
      sendResetPasswordOtpEmail: jest.fn().mockResolvedValue(false),
    };

    const authService = new AuthService(mockPrisma as never, jwtService, mockEmail as never);
    const sendRes = await authService.sendRegisterOtp({ email: 'ceo@test.vn', name: 'CEO' });

    expect(sendRes).not.toHaveProperty('debugOtp');

    await expect(
      authService.register({
        email: 'ceo@test.vn',
        password: 'StrongPassword1!',
        name: 'CEO',
        otp: '123456',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('nhập sai OTP quá 5 lần tự động xóa hủy OTP đó và bắt buộc tạo mã OTP mới (kể cả nhập đúng ở lần 6 vẫn từ chối)', async () => {
    let capturedOtp = '';
    const mockPrisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-sec-1',
          email: 'owner@bepviet.vn',
          name: 'Chủ DN',
        }),
      },
    };
    const mockEmail = {
      sendOtpEmail: jest.fn(),
      sendResetPasswordOtpEmail: jest.fn(async (_email: string, _name: string, code: string) => {
        capturedOtp = code;
        return true;
      }),
    };

    const authService = new AuthService(mockPrisma as never, jwtService, mockEmail as never);
    await authService.sendForgotPasswordOtp({ email: 'owner@bepviet.vn' });
    expect(capturedOtp).toHaveLength(6);

    const wrongOtp = capturedOtp === '111111' ? '222222' : '111111';

    // Lần sai 1 -> 4: thông báo số lần thử còn lại
    for (let i = 1; i <= 4; i++) {
      await expect(
        authService.verifyForgotPasswordOtp({ email: 'owner@bepviet.vn', otp: wrongOtp }),
      ).rejects.toThrow(`còn ${5 - i} lần thử`);
    }

    // Lần sai thứ 5: XÓA HỦY mã OTP ngay lập tức
    await expect(
      authService.verifyForgotPasswordOtp({ email: 'owner@bepviet.vn', otp: wrongOtp }),
    ).rejects.toThrow('đã bị xóa hủy');

    // Lần thứ 6: dù kẻ tấn công nhập ĐÚNG mã OTP vừa rồi cũng bị từ chối vì OTP đã bị xóa khỏi bộ nhớ!
    await expect(
      authService.verifyForgotPasswordOtp({ email: 'owner@bepviet.vn', otp: capturedOtp }),
    ).rejects.toThrow('không tồn tại hoặc đã bị hủy');
  });

  it('vô hiệu hóa TỨC THÌ toàn bộ Access Token cũ ngay khi người dùng đổi mật khẩu hoặc đăng xuất', async () => {
    let currentDbHash = await bcrypt.hash('OldPassword123!', 10);
    const mockPrisma = {
      user: {
        findUnique: jest.fn().mockImplementation(() =>
          Promise.resolve({
            id: 'user-sec-1',
            email: 'owner@bepviet.vn',
            name: 'Chủ DN',
            role: UserRole.owner,
            passwordHash: currentDbHash,
            memberships: [],
          }),
        ),
        update: jest.fn().mockImplementation(({ data }: { data: { passwordHash: string } }) => {
          currentDbHash = data.passwordHash;
          return Promise.resolve({ id: 'user-sec-1' });
        }),
      },
    };
    const mockEmail = { sendOtpEmail: jest.fn(), sendResetPasswordOtpEmail: jest.fn() };
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) } as unknown as Reflector;

    const authService = new AuthService(mockPrisma as never, jwtService, mockEmail as never);
    const jwtGuard = new JwtAuthGuard(jwtService, reflector, mockPrisma as never);

    // 1. Đăng nhập lấy Token cũ (hạn 7 ngày)
    const loginRes = await authService.login({
      email: 'owner@bepviet.vn',
      password: 'OldPassword123!',
    });
    const oldToken = loginRes.accessToken;
    expect(await jwtGuard.canActivate(createMockHttpContext(oldToken))).toBe(true);

    // 2. Người dùng đổi sang mật khẩu mới
    const changeRes = await authService.changePassword('user-sec-1', {
      oldPassword: 'OldPassword123!',
      newPassword: 'NewPassword456!',
    });

    // 3. Token cũ bị từ chối NGAY LẬP TỨC (dù thời hạn 7 ngày chưa hết!)
    await expect(jwtGuard.canActivate(createMockHttpContext(oldToken))).rejects.toThrow(
      UnauthorizedException,
    );

    // 4. Token mới cấp sau khi đổi mật khẩu hoạt động bình thường
    const newToken = changeRes.accessToken;
    expect(await jwtGuard.canActivate(createMockHttpContext(newToken))).toBe(true);

    // 5. Khi bấm Đăng xuất -> thu hồi JTI -> Token mới cũng chết ngay lập tức
    const decoded = jwtService.decode(newToken) as { jti: string; exp: number };
    await authService.logout(decoded.jti, decoded.exp);
    await expect(jwtGuard.canActivate(createMockHttpContext(newToken))).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
