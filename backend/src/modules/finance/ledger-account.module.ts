import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerAccountController } from '../../adapter/input/api/v1/ledger-account.controller';
import { LedgerAccountServiceImpl } from '../../application/services/ledger-account.service.impl';
import { LedgerDetailService } from '../../application/services/ledger-detail.service';
import { LedgerVoucherService } from '../../application/services/ledger-voucher.service';
import { LedgerVoucherController } from '../../adapter/input/api/v1/ledger-voucher.controller';
import { PartyStatementService } from '../../application/services/party-statement.service';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';

@Module({
  controllers: [LedgerAccountController, LedgerVoucherController],
  providers: [PrismaService, LedgerAccountServiceImpl, LedgerDetailService, LedgerVoucherService, PartyStatementService, LedgerPostingService],
})
export class LedgerAccountModule {}
