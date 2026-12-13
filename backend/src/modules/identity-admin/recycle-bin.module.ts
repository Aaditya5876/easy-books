import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { RecycleBinServiceImpl } from '../../application/services/recycle-bin.service.impl';
import { RecycleBinController } from '../../adapter/input/api/v1/recycle-bin.controller';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';
import { NotificationModule } from '../communication/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [RecycleBinController],
  providers: [PrismaService, RecycleBinServiceImpl, LedgerPostingService],
})
export class RecycleBinModule {}
