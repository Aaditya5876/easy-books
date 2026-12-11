import { Module } from '@nestjs/common';
import { NotificationModule } from '../communication/notification.module';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { SalesController } from '../../adapter/input/api/v1/sales.controller';
import { SalesServiceImpl } from '../../application/services/sales.service.impl';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';
import { MailService } from '../../application/services/mail.service';

@Module({
  imports: [NotificationModule],
  controllers: [SalesController],
  providers: [PrismaService, SalesServiceImpl, LedgerPostingService, MailService],
  exports: [SalesServiceImpl, LedgerPostingService],
})
export class SalesModule {}
