import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(private readonly configService: ConfigService) {}

  async sendOtpEmail(toEmail: string, toName: string, otpCode: string): Promise<boolean> {
    const apiKey = this.configService.get<string>('BREVO_API_KEY');
    const senderEmail = this.configService.get<string>('BREVO_SENDER_EMAIL');
    const senderName = this.configService.get<string>('BREVO_SENDER_NAME') || 'CELRA Compliance';

    if (!apiKey || !senderEmail) {
      this.logger.warn(`BREVO_API_KEY hoặc BREVO_SENDER_EMAIL chưa được cấu hình.`);
      this.logger.warn(`=======================================================`);
      this.logger.warn(`🔑 [DEV FALLBACK] MÃ OTP ĐĂNG KÝ CHO [${toEmail}]: >>> ${otpCode} <<<`);
      this.logger.warn(`=======================================================`);
      return false;
    }

    const url = 'https://api.brevo.com/v3/smtp/email';

    const payload = {
      sender: {
        name: senderName,
        email: senderEmail,
      },
      to: [
        {
          email: toEmail,
          name: toName || toEmail,
        },
      ],
      subject: `[CELRA] Mã xác thực OTP của bạn: ${otpCode}`,
      htmlContent: `
        <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
          <h2 style="color: #0052cc; text-align: center; margin-bottom: 8px;">Xác Thực Tài Khoản CELRA</h2>
          <p style="color: #334155; font-size: 14px;">Xin chào <strong>${toName || 'Quý khách'}</strong>,</p>
          <p style="color: #334155; font-size: 14px;">Bạn đang thực hiện đăng ký tài khoản doanh nghiệp trên nền tảng CELRA. Mã xác thực OTP của bạn là:</p>
          <div style="text-align: center; margin: 24px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #0052cc; background-color: #eff6ff; padding: 12px 28px; border-radius: 8px; border: 1px dashed #3b82f6; display: inline-block;">
              ${otpCode}
            </span>
          </div>
          <p style="color: #64748b; font-size: 13px; line-height: 1.5;">
            • Mã này có hiệu lực trong vòng <strong>5 phút</strong>.<br/>
            • Tuyệt đối không cung cấp mã OTP này cho bất kỳ ai để bảo vệ an toàn thông tin doanh nghiệp.
          </p>
        </div>
      `,
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'accept': 'application/json',
          'api-key': apiKey || '',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorData = await response.json();
        this.logger.error(`Brevo gửi email thất bại: ${JSON.stringify(errorData)}`);
        return false;
      }

      this.logger.log(`Đã gửi mã OTP thành công tới: ${toEmail}`);
      return true;
    } catch (error: any) {
      this.logger.error(`Lỗi kết nối tới Brevo API: ${error.message}`);
      return false;
    }
  }

  async sendResetPasswordOtpEmail(toEmail: string, toName: string, otpCode: string): Promise<boolean> {
    const apiKey = this.configService.get<string>('BREVO_API_KEY');
    const senderEmail = this.configService.get<string>('BREVO_SENDER_EMAIL');
    const senderName = this.configService.get<string>('BREVO_SENDER_NAME') || 'CELRA Compliance';

    if (!apiKey || !senderEmail) {
      this.logger.warn(`BREVO_API_KEY hoặc BREVO_SENDER_EMAIL chưa được cấu hình.`);
      this.logger.warn(`=======================================================`);
      this.logger.warn(`🔑 [DEV FALLBACK] MÃ OTP KHÔI PHỤC MẬT KHẨU CHO [${toEmail}]: >>> ${otpCode} <<<`);
      this.logger.warn(`=======================================================`);
      return false;
    }

    const url = 'https://api.brevo.com/v3/smtp/email';

    const payload = {
      sender: {
        name: senderName,
        email: senderEmail,
      },
      to: [
        {
          email: toEmail,
          name: toName || toEmail,
        },
      ],
      subject: `[CELRA] Mã xác thực OTP khôi phục mật khẩu: ${otpCode}`,
      htmlContent: `
        <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
          <h2 style="color: #0052cc; text-align: center; margin-bottom: 8px;">Khôi Phục Mật Khẩu CELRA</h2>
          <p style="color: #334155; font-size: 14px;">Xin chào <strong>${toName || 'Quý khách'}</strong>,</p>
          <p style="color: #334155; font-size: 14px;">Hệ thống nhận được yêu cầu đặt lại mật khẩu cho tài khoản liên kết với email này. Mã xác thực OTP của bạn là:</p>
          <div style="text-align: center; margin: 24px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #0052cc; background-color: #eff6ff; padding: 12px 28px; border-radius: 8px; border: 1px dashed #3b82f6; display: inline-block;">
              ${otpCode}
            </span>
          </div>
          <p style="color: #64748b; font-size: 13px; line-height: 1.5;">
            • Mã này có hiệu lực trong vòng <strong>5 phút</strong>.<br/>
            • Tuyệt đối không chia sẻ mã này cho bất kỳ ai. Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua thư này.
          </p>
        </div>
      `,
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'accept': 'application/json',
          'api-key': apiKey || '',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorData = await response.json();
        this.logger.error(`Brevo gửi email khôi phục mật khẩu thất bại: ${JSON.stringify(errorData)}`);
        return false;
      }

      this.logger.log(`Đã gửi mã OTP khôi phục mật khẩu thành công tới: ${toEmail}`);
      return true;
    } catch (error: any) {
      this.logger.error(`Lỗi kết nối tới Brevo API: ${error.message}`);
      return false;
    }
  }

  private escapeHtml(raw: string): string {
    return String(raw || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async sendMemberInviteEmail(params: {
    toEmail: string;
    toName: string;
    orgName: string;
    roleName: string;
    loginUrl: string;
    tempPassword?: string;
  }): Promise<boolean> {
    const apiKey = this.configService.get<string>('BREVO_API_KEY');
    const senderEmail = this.configService.get<string>('BREVO_SENDER_EMAIL');
    const senderName = this.configService.get<string>('BREVO_SENDER_NAME') || 'CELRA Compliance';

    const safeName = this.escapeHtml(params.toName || params.toEmail);
    const safeOrg = this.escapeHtml(params.orgName);
    const safeRole = this.escapeHtml(params.roleName);
    const safeEmail = this.escapeHtml(params.toEmail);
    const safeUrl = this.escapeHtml(params.loginUrl);

    if (!apiKey || !senderEmail) {
      this.logger.warn(`BREVO_API_KEY hoặc BREVO_SENDER_EMAIL chưa được cấu hình.`);
      this.logger.warn(`=======================================================`);
      this.logger.warn(
        `📧 [DEV FALLBACK] MỜI THÀNH VIÊN [${params.toEmail}] vào "${params.orgName}" (${params.roleName})` +
          (params.tempPassword ? ` | Mật khẩu tạm: ${params.tempPassword}` : ' | Đã có tài khoản'),
      );
      this.logger.warn(`=======================================================`);
      return false;
    }

    const passwordBlock = params.tempPassword
      ? `
        <div style="margin: 20px 0; padding: 16px; background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px;">
          <p style="margin: 0 0 8px; color: #334155; font-size: 13px;"><strong>Thông tin đăng nhập lần đầu:</strong></p>
          <p style="margin: 4px 0; color: #0f172a; font-size: 14px;">• Email: <strong>${safeEmail}</strong></p>
          <p style="margin: 4px 0; color: #0f172a; font-size: 14px;">• Mật khẩu tạm (1 lần): <strong style="color: #0052cc; font-family: monospace; font-size: 16px;">${this.escapeHtml(params.tempPassword)}</strong></p>
          <p style="margin: 10px 0 0; color: #b45309; font-size: 12.5px;">* Hệ thống sẽ yêu cầu bạn đổi sang mật khẩu mới ngay sau khi đăng nhập lần đầu.</p>
        </div>
      `
      : `
        <p style="color: #334155; font-size: 14px;">
          Tài khoản CELRA hiện tại của bạn (<strong>${safeEmail}</strong>) đã được kích hoạt quyền truy cập vào doanh nghiệp này. Bạn có thể đăng nhập bằng mật khẩu hiện tại của mình.
        </p>
      `;

    const subject = params.tempPassword
      ? `[CELRA] Tài khoản & Lời mời tham gia "${params.orgName}"`
      : `[CELRA] Bạn đã được thêm vào doanh nghiệp "${params.orgName}"`;

    const payload = {
      sender: { name: senderName, email: senderEmail },
      to: [{ email: params.toEmail, name: params.toName || params.toEmail }],
      subject,
      htmlContent: `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
          <h2 style="color: #0052cc; text-align: center; margin-bottom: 12px;">Lời Mời Tham Gia Doanh Nghiệp Trên CELRA</h2>
          <p style="color: #334155; font-size: 14px;">Xin chào <strong>${safeName}</strong>,</p>
          <p style="color: #334155; font-size: 14px;">
            Bạn đã được mời tham gia doanh nghiệp <strong>${safeOrg}</strong> với vai trò <strong>${safeRole}</strong>.
          </p>
          ${passwordBlock}
          <div style="text-align: center; margin: 24px 0;">
            <a href="${safeUrl}" style="display: inline-block; background-color: #1677ff; color: #ffffff; text-decoration: none; font-weight: bold; padding: 12px 28px; border-radius: 8px; font-size: 14px;">
              Đăng Nhập CELRA Ngay
            </a>
          </div>
          <p style="color: #64748b; font-size: 12px; text-align: center;">
            Hoặc truy cập đường dẫn: ${safeUrl}
          </p>
        </div>
      `,
    };

    try {
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          accept: 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        this.logger.error(`Brevo gửi email mời thành viên thất bại: ${JSON.stringify(errorData)}`);
        return false;
      }

      this.logger.log(`Đã gửi email mời thành viên thành công tới: ${params.toEmail}`);
      return true;
    } catch (error: unknown) {
      this.logger.error(`Lỗi kết nối tới Brevo API khi mời thành viên: ${(error as Error)?.message}`);
      return false;
    }
  }
}
