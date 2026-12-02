import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { InventoryController } from '../../adapter/input/api/v1/inventory.controller';
import { InventoryServiceImpl } from '../../application/services/inventory.service.impl';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';
import { NotificationModule } from '../communication/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [InventoryController],
  providers: [PrismaService, InventoryServiceImpl, LedgerPostingService],
})
export class InventoryModule {}
