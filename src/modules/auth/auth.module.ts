import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { EmailService } from './email.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const configuredSecret = config.get<string>('JWT_SECRET')?.trim();
        const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.JEST_WORKER_ID);
        if (!configuredSecret && !isTestEnv) {
          throw new Error(
            '[SECURITY CRITICAL] Thiếu cấu hình biến môi trường JWT_SECRET trong .env. Hệ thống từ chối khởi động bằng khóa mặc định.',
          );
        }
        return {
          secret: configuredSecret || crypto.randomBytes(32).toString('hex'),
          signOptions: {
            expiresIn: (config.get<string>('JWT_EXPIRES_IN', '7d') as `${number}d`) || '7d',
          },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtAuthGuard, RolesGuard, EmailService],
  exports: [AuthService, JwtModule, JwtAuthGuard, RolesGuard, EmailService],
})
export class AuthModule {}
