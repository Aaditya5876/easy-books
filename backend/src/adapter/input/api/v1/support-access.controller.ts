import { Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { SupportAccessService } from '../../../../application/services/support-access.service';

// Client data is private: the client allows GeoInfosys support access; every
// support session is recorded and shown to the client.
@ApiTags('Support access')
@ApiBearerAuth()
@Controller('api/v1/support')
export class SupportAccessController {
  constructor(private readonly service: SupportAccessService) {}

  // ── The client's admin ──
  @Get('access')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Support access the client allows now, and open sessions' })
  @ApiQuery({ name: 'companyId', required: true })
  getAccess(@Query('companyId') companyId: string) {
    return this.service.getAccess(companyId);
  }

  @Put('access')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Turn support access on/off ({ access: OFF|VIEW|FULL, duration: 24h|7d|untilOff })' })
  @ApiQuery({ name: 'companyId', required: true })
  setAccess(@Query('companyId') companyId: string, @Req() req: any, @Body() body: { access?: string; duration?: string }) {
    return this.service.setAccess(companyId, req.user, body ?? {});
  }

  @Get('history')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Every support session and permission change' })
  @ApiQuery({ name: 'companyId', required: true })
  history(@Query('companyId') companyId: string) {
    return this.service.history(companyId);
  }

  @Get('sessions/:id/activity')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Each page opened and change made in one support session' })
  @ApiQuery({ name: 'companyId', required: true })
  activity(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.activity(companyId, id);
  }

  // ── GeoInfosys ──
  @Post('sessions')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Open a client in support mode ({ companyId, reason, emergency?, confirmName? })' })
  start(@Req() req: any, @Body() body: { companyId?: string; reason?: string; emergency?: boolean; confirmName?: string }) {
    return this.service.startSession(req.user, body ?? {});
  }

  @Post('requests')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Ask the client to allow support access ({ companyId, reason }); gives no access by itself' })
  request(@Req() req: any, @Body() body: { companyId?: string; reason?: string }) {
    return this.service.requestAccess(req.user, body ?? {});
  }

  @Get('sessions/current')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'My open support session in this company (for the banner)' })
  @ApiQuery({ name: 'companyId', required: true })
  current(@Req() req: any, @Query('companyId') companyId: string) {
    return this.service.current(req.user, companyId);
  }

  @Post('sessions/:id/end')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'End my support session' })
  end(@Req() req: any, @Param('id') id: string) {
    return this.service.end(req.user, id);
  }
}
