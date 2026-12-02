import { Module } from '@nestjs/common';
import { PrismaService } from '../../../core/db/psql/prisma.client';
import { TdsController } from '../../adapter/input/api/v1/tds.controller';
import { TdsService } from '../../application/services/tds.service';
import { LedgerPostingService } from '../../application/services/ledger-posting.service';

@Module({
  controllers: [TdsController],
  providers: [PrismaService, TdsService, LedgerPostingService],
})
export class TdsModule {}
