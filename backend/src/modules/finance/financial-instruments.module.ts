import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { ChequeServiceImpl } from '../../application/services/cheque.service.impl';
import { BankGuaranteeServiceImpl } from '../../application/services/bank-guarantee.service.impl';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';
import { ChequeController } from '../../adapter/input/api/v1/cheque.controller';
import { BankGuaranteeController } from '../../adapter/input/api/v1/bank-guarantee.controller';
import { TransactionModule } from './transaction.module';

@Module({
  imports: [TransactionModule],
  controllers: [ChequeController, BankGuaranteeController],
  providers: [PrismaService, LedgerPostingService, ChequeServiceImpl, BankGuaranteeServiceImpl],
  exports: [ChequeServiceImpl, BankGuaranteeServiceImpl],
})
export class FinancialInstrumentsModule {}
