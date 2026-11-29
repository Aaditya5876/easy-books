import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { LedgerAccountController } from '../../adapter/input/api/v1/ledger-account.controller';
import { LedgerAccountServiceImpl } from '../../application/services/ledger-account.service.impl';
import { LedgerDetailService } from '../../application/services/ledger-detail.service';
import { PartyStatementService } from '../../application/services/party-statement.service';

@Module({
  controllers: [LedgerAccountController],
  providers: [PrismaService, LedgerAccountServiceImpl, LedgerDetailService, PartyStatementService],
})
export class LedgerAccountModule {}
