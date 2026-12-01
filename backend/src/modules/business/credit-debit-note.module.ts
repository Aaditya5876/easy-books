import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { BillReturnService } from '../../application/services/bill-return.service';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';
import { CreditNoteController } from '../../adapter/input/api/v1/credit-note.controller';
import { DebitNoteController } from '../../adapter/input/api/v1/debit-note.controller';
import { NotificationModule } from '../communication/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [CreditNoteController, DebitNoteController],
  providers: [PrismaService, LedgerPostingService, BillReturnService],
  exports: [BillReturnService],
})
export class CreditDebitNoteModule {}
