import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { UserRole } from '@prisma/client';

export class CreateOrganizationRoleDto {
  @IsString()
  @IsNotEmpty({ message: 'Tên vai trò không được để trống' })
  @MinLength(2, { message: 'Tên vai trò phải có ít nhất 2 ký tự' })
  @MaxLength(80, { message: 'Tên vai trò tối đa 80 ký tự' })
  name!: string;

  @IsString()
  @IsNotEmpty({ message: 'Mã vai trò không được để trống' })
  @MinLength(2, { message: 'Mã vai trò phải có ít nhất 2 ký tự' })
  @MaxLength(50, { message: 'Mã vai trò tối đa 50 ký tự' })
  code!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'Mô tả tối đa 300 ký tự' })
  description?: string;

  @IsOptional()
  @IsEnum(UserRole)
  baseSystemRole?: UserRole;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissionCodes?: string[];
}

export class UpdateOrganizationRoleDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Tên vai trò phải có ít nhất 2 ký tự' })
  @MaxLength(80, { message: 'Tên vai trò tối đa 80 ký tự' })
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Mã vai trò phải có ít nhất 2 ký tự' })
  @MaxLength(50, { message: 'Mã vai trò tối đa 50 ký tự' })
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'Mô tả tối đa 300 ký tự' })
  description?: string;

  @IsOptional()
  @IsEnum(UserRole)
  baseSystemRole?: UserRole;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissionCodes?: string[];
}

export class CloneOrganizationRoleDto {
  @IsString()
  @IsNotEmpty({ message: 'Tên vai trò mới không được để trống' })
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @IsString()
  @IsNotEmpty({ message: 'Mã vai trò mới không được để trống' })
  @MinLength(2)
  @MaxLength(50)
  code!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}

export class DeleteOrganizationRoleDto {
  @IsOptional()
  @IsString()
  fallbackRoleId?: string;
}

export class AssignMemberRoleDto {
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng chọn vai trò cần gán' })
  organizationRoleId!: string;
}
