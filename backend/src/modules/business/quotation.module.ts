import { Module } from '@nestjs/common';
import { NotificationModule } from '../communication/notification.module';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { QuotationController } from '../../adapter/input/api/v1/quotation.controller';
import { MailService } from '../../application/services/mail.service';
import { QuotationServiceImpl } from '../../application/services/quotation.service.impl';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';

@Module({
  imports: [NotificationModule],
  controllers: [QuotationController],
  providers: [PrismaService, LedgerPostingService, QuotationServiceImpl, MailService],
  exports: [QuotationServiceImpl],
})
export class QuotationModule {}
