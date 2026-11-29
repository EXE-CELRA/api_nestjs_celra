import { Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module';
import { OrganizationRoleController } from './organization-role.controller';
import { OrganizationRoleService } from './organization-role.service';
import { PermissionScannerService } from './permission-scanner.service';
import { PermissionGuard } from './permission.guard';

@Global()
@Module({
  imports: [DiscoveryModule, AuthModule],
  controllers: [OrganizationRoleController],
  providers: [
    OrganizationRoleService,
    PermissionScannerService,
    PermissionGuard,
  ],
  exports: [
    OrganizationRoleService,
    PermissionScannerService,
    PermissionGuard,
  ],
})
export class OrganizationRoleModule {}
