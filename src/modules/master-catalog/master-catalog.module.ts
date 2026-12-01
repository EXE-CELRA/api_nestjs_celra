import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import {
  AdminMasterCatalogController,
  MasterCatalogController,
} from './master-catalog.controller';
import { MasterCatalogService } from './master-catalog.service';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [MasterCatalogController, AdminMasterCatalogController],
  providers: [MasterCatalogService],
  exports: [MasterCatalogService],
})
export class MasterCatalogModule {}
