import { IsEmail, IsNotEmpty, IsString, IsEnum, IsOptional, IsIn } from 'class-validator';
import { MembershipStatus, UserRole } from '@prisma/client';

export class InviteMemberDto {
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsEnum(UserRole)
  @IsOptional()
  role?: UserRole;

  @IsOptional()
  @IsString()
  organizationRoleId?: string;

  @IsOptional()
  @IsString()
  roleTitle?: string;

  @IsOptional()
  @IsString()
  departmentId?: string;

  @IsOptional()
  @IsString()
  phone?: string;
}

export class UpdateMemberDto {
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsString()
  organizationRoleId?: string;

  @IsOptional()
  @IsString()
  roleTitle?: string;

  @IsOptional()
  @IsString()
  departmentId?: string;
}

export class UpdateMemberStatusDto {
  @IsNotEmpty({ message: 'Trạng thái không được để trống' })
  @IsIn([MembershipStatus.active, MembershipStatus.suspended], {
    message: 'Trạng thái chỉ chấp nhận active (Hoạt động) hoặc suspended (Đã khóa)',
  })
  status!: MembershipStatus;
}
