import { Controller, Get, Query, Req, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../../../../core/db/psql/prisma.client';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AuditLogService } from '../../../../application/services/audit-log.service';
import { Roles } from '../../../../modules/decorators/roles.decorator';

@ApiTags('Audit Log')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('api/v1/audit-logs')
export class AuditLogController {
  constructor(private readonly service: AuditLogService, private readonly prisma: PrismaService) {}

  // A client's audit log is the client's: GeoInfosys support (SUPER_ADMIN
  // passes every role check) reads only companies it belongs to itself.
  private async assertOwnCompany(req: any, companyId: string) {
    if (req.user?.role !== 'SUPER_ADMIN') return;
    const member = await this.prisma.userCompany.findFirst({ where: { userId: req.user.sub, companyId }, select: { id: true } });
    if (!member) throw new ForbiddenException("A client's audit log is private to the client");
  }

  @Get('modules')
  @ApiOperation({ summary: 'The modules that appear in this company audit log (for the filter)' })
  @ApiQuery({ name: 'companyId', required: true })
  async modules(@Query('companyId') companyId: string, @Req() req: any) {
    await this.assertOwnCompany(req, companyId);
    return this.service.modules(companyId);
  }

  @Get()
  @ApiOperation({ summary: 'List audit log entries (who did what, when) — ADMIN only' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'module', required: false })
  @ApiQuery({ name: 'action', required: false })
  @ApiQuery({ name: 'dateFrom', required: false })
  @ApiQuery({ name: 'dateTo', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'page', required: false })
  async findAll(
    @Req() req: any,
    @Query('companyId') companyId: string,
    @Query('userId') userId?: string,
    @Query('module') module?: string,
    @Query('action') action?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('limit') limit?: string,
    @Query('page') page?: string,
  ) {
    await this.assertOwnCompany(req, companyId);
    return this.service.list({
      companyId,
      userId,
      module,
      action,
      dateFrom,
      dateTo,
      limit: limit ? Number(limit) : undefined,
      page: page ? Number(page) : undefined,
    });
  }
}
