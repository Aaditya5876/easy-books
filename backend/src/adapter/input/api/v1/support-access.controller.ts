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

  @Get('requests')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'GeoInfosys requests for access, newest first' })
  @ApiQuery({ name: 'companyId', required: true })
  listRequests(@Query('companyId') companyId: string) {
    return this.service.listRequests(companyId);
  }

  @Post('requests/:id/accept')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Accept a request: access opens exactly as asked' })
  @ApiQuery({ name: 'companyId', required: true })
  accept(@Query('companyId') companyId: string, @Req() req: any, @Param('id') id: string) {
    return this.service.answerRequest(companyId, req.user, id, true);
  }

  @Post('requests/:id/reject')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Reject a request' })
  @ApiQuery({ name: 'companyId', required: true })
  reject(@Query('companyId') companyId: string, @Req() req: any, @Param('id') id: string) {
    return this.service.answerRequest(companyId, req.user, id, false);
  }

  // ── Help: the client's admin asks GeoInfosys ──
  @Post('help')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Ask GeoInfosys for help ({ problem, duration: 24h|7d, files? }); accepting it opens view-and-fix access' })
  @ApiQuery({ name: 'companyId', required: true })
  askHelp(@Query('companyId') companyId: string, @Req() req: any, @Body() body: { problem?: string; duration?: string; files?: string[] }) {
    return this.service.askHelp(companyId, req.user, body ?? {});
  }

  @Get('help')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'This company\'s help requests, newest first' })
  @ApiQuery({ name: 'companyId', required: true })
  listHelp(@Query('companyId') companyId: string) {
    return this.service.listHelp(companyId);
  }

  @Post('help/:id/cancel')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Cancel a help request (turns support access off if GeoInfosys was helping)' })
  @ApiQuery({ name: 'companyId', required: true })
  cancelHelp(@Query('companyId') companyId: string, @Req() req: any, @Param('id') id: string) {
    return this.service.cancelHelp(companyId, req.user, id);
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
  @ApiOperation({ summary: 'Ask the client for support access ({ companyId, reason, level: VIEW|FULL, duration: 24h|7d }); opens nothing' })
  request(@Req() req: any, @Body() body: { companyId?: string; reason?: string; level?: string; duration?: string }) {
    return this.service.requestAccess(req.user, body ?? {});
  }

  @Get('client-access')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'What this client allows right now, and the request waiting for their answer ({ access, until, request })' })
  @ApiQuery({ name: 'companyId', required: true })
  clientAccess(@Query('companyId') companyId: string) {
    return this.service.clientAccess(companyId);
  }

  @Get('requests/pending')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'The request waiting for this client\'s answer ({ request: … | null })' })
  @ApiQuery({ name: 'companyId', required: true })
  async pendingRequest(@Query('companyId') companyId: string) {
    return { request: await this.service.pendingRequest(companyId) };
  }

  @Get('help/open')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Open and in-progress help requests from every client' })
  openHelp() {
    return this.service.openHelp();
  }

  @Post('help/:id/accept')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Accept a help request: view-and-fix access opens for the time the client chose' })
  acceptHelp(@Req() req: any, @Param('id') id: string) {
    return this.service.acceptHelp(req.user, id);
  }

  @Post('help/:id/solve')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Mark a help request solved ({ note? }): support access turns off' })
  solveHelp(@Req() req: any, @Param('id') id: string, @Body() body: { note?: string }) {
    return this.service.solveHelp(req.user, id, body ?? {});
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
