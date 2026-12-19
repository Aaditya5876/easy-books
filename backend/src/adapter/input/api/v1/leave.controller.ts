import { Controller, Get, Post, Put, Delete, Patch, Body, Param, Query, Request } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { LeaveServiceImpl } from '../../../../application/services/leave.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';
import { RequiresStaffTag } from '../../../../modules/decorators/requires-staff-tag.decorator';

@ApiTags('Leave')
@ApiBearerAuth()
@RequiresModule('HRMS_LEAVE')
@Controller('api/v1/leave')
export class LeaveController {
  constructor(private readonly service: LeaveServiceImpl) {}

  // ─── Self-service (any authenticated staff role — overrides the class-level
  // roles above where narrower) ────────────────────────────────────────────────

  @Get('self/context')
  @Roles('ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER')
  @ApiOperation({ summary: "Get the current user's own leave balances" })
  @ApiQuery({ name: 'companyId', required: true })
  selfContext(@Request() req: any, @Query('companyId') companyId: string) {
    return this.service.getSelfContext(companyId, req.user.email);
  }

  @Get('self/requests')
  @Roles('ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER')
  @ApiOperation({ summary: "Get the current user's own leave requests" })
  @ApiQuery({ name: 'companyId', required: true })
  selfRequests(@Request() req: any, @Query('companyId') companyId: string) {
    return this.service.findSelfRequests(companyId, req.user.email);
  }

  @Post('self/requests')
  @Roles('ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER')
  @ApiOperation({ summary: 'Submit a leave request for the current user' })
  @ApiQuery({ name: 'companyId', required: true })
  createSelfRequest(
    @Request() req: any,
    @Query('companyId') companyId: string,
    @Body() body: { leaveTypeId: string; startDate: string; endDate: string; reason?: string; halfDay?: boolean; attachments?: unknown },
  ) {
    return this.service.createSelfRequest(companyId, req.user.email, body);
  }

  // "3 paid + 2 unpaid" before the request is sent.
  @Post('self/preview')
  @Roles('ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER')
  @ApiOperation({ summary: 'Working days, paid and unpaid days of a leave the current user is about to ask for' })
  @ApiQuery({ name: 'companyId', required: true })
  previewSelf(
    @Request() req: any,
    @Query('companyId') companyId: string,
    @Body() body: { leaveTypeId: string; startDate: string; endDate: string; halfDay?: boolean },
  ) {
    return this.service.previewSelf(companyId, req.user.email, body);
  }

  @Patch('self/requests/:id/cancel')
  @Roles('ADMIN', 'ACCOUNTANT', 'STAFF', 'TEACHER')
  @ApiOperation({ summary: "Cancel one of the current user's own leave requests" })
  @ApiQuery({ name: 'companyId', required: true })
  cancelSelfRequest(@Request() req: any, @Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.cancelSelfRequest(id, companyId, req.user.email);
  }

  // ─── Holidays (leave days and payroll skip them) ─────────────────────────────

  @Get('holidays')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: "The company's holidays (optionally one AD year)" })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'year', required: false })
  listHolidays(@Query('companyId') companyId: string, @Query('year') year?: string) {
    return this.service.listHolidays(companyId, year);
  }

  @Post('holidays')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('HR')
  @ApiOperation({ summary: 'Add a holiday' })
  @ApiQuery({ name: 'companyId', required: true })
  createHoliday(@Query('companyId') companyId: string, @Body() body: { date: string; name: string }) {
    return this.service.createHoliday(companyId, body);
  }

  @Delete('holidays/:id')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('HR')
  @ApiOperation({ summary: 'Remove a holiday' })
  @ApiQuery({ name: 'companyId', required: true })
  removeHoliday(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.removeHoliday(id, companyId);
  }

  // ─── Leave Types ─────────────────────────────────────────────────────────────

  @Get('types')
  // TEACHER too — the My Leave apply form lists these for every role.
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Get all leave types' })
  @ApiQuery({ name: 'companyId', required: true })
  findAllTypes(@Query('companyId') companyId: string) {
    return this.service.findAllTypes(companyId);
  }

  @Post('types')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Create a leave type' })
  @ApiQuery({ name: 'companyId', required: true })
  createType(@Query('companyId') companyId: string, @Body() body: { name: string; daysPerYear: number; isPaid?: boolean }) {
    return this.service.createType(companyId, body);
  }

  @Put('types/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Update a leave type' })
  @ApiQuery({ name: 'companyId', required: true })
  updateType(@Param('id') id: string, @Query('companyId') companyId: string, @Body() body: any) {
    return this.service.updateType(id, companyId, body);
  }

  @Delete('types/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Delete a leave type' })
  @ApiQuery({ name: 'companyId', required: true })
  removeType(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.removeType(id, companyId);
  }

  // ─── Leave Balances ──────────────────────────────────────────────────────────

  // A plain STAFF login may read only their OWN balance (My Leave shows it);
  // anyone's balance is for ADMIN / ACCOUNTANT / HR-tagged STAFF.
  @Get('balances/:employeeId')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Get leave balances for an employee' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'fiscalYear', required: false, example: '2081-82' })
  async getBalances(
    @Param('employeeId') employeeId: string,
    @Query('companyId') companyId: string,
    @Query('fiscalYear') fiscalYear: string,
    @Request() req: any,
  ) {
    await this.service.assertOwnUnlessHr(req.user, companyId, employeeId);
    return this.service.getBalances(employeeId, companyId, fiscalYear);
  }

  @Post('balances/allocate')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Allocate leave days to an employee' })
  @ApiQuery({ name: 'companyId', required: true })
  allocate(
    @Query('companyId') companyId: string,
    @Body() body: { employeeId: string; leaveTypeId: string; fiscalYear: string; totalDays: number },
  ) {
    return this.service.allocateLeave(companyId, body.employeeId, body.leaveTypeId, body.fiscalYear, body.totalDays);
  }

  @Post('balances/carryover')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Run year-end leave carryover for all employees' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'fromFiscalYear', required: true, example: '2081-82' })
  @ApiQuery({ name: 'toFiscalYear', required: true, example: '2082-83' })
  carryover(
    @Query('companyId') companyId: string,
    @Query('fromFiscalYear') fromFiscalYear: string,
    @Query('toFiscalYear') toFiscalYear: string,
  ) {
    return this.service.carryoverLeave(companyId, fromFiscalYear, toFiscalYear);
  }

  // ─── Leave Requests ──────────────────────────────────────────────────────────

  // Everyone's leave (with reasons) is HR work. Staff use the /self routes.
  @Get('requests')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('HR')
  @ApiOperation({ summary: 'Get all leave requests' })
  @ApiQuery({ name: 'companyId', required: true })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiQuery({ name: 'status', required: false })
  findRequests(
    @Query('companyId') companyId: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: string,
  ) {
    return this.service.findRequests(companyId, { employeeId, status });
  }

  @Get('requests/:id')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('HR')
  @ApiOperation({ summary: 'Get a leave request by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findRequestById(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findRequestById(id, companyId);
  }

  @Post('requests')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('HR')
  @ApiOperation({ summary: 'Submit a leave request' })
  @ApiQuery({ name: 'companyId', required: true })
  createRequest(
    @Query('companyId') companyId: string,
    @Body() body: { employeeId: string; leaveTypeId: string; startDate: string; endDate: string; reason?: string; halfDay?: boolean; attachments?: unknown },
  ) {
    return this.service.createRequest(companyId, body);
  }

  @Post('requests/preview')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('HR')
  @ApiOperation({ summary: 'Working days, paid and unpaid days of a leave, before asking for it' })
  @ApiQuery({ name: 'companyId', required: true })
  preview(
    @Query('companyId') companyId: string,
    @Body() body: { employeeId: string; leaveTypeId: string; startDate: string; endDate: string; halfDay?: boolean },
  ) {
    return this.service.preview(companyId, body);
  }

  @Patch('requests/:id/approve')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Approve a leave request' })
  @ApiQuery({ name: 'companyId', required: true })
  approve(@Param('id') id: string, @Query('companyId') companyId: string, @Request() req: any) {
    return this.service.approveRequest(id, companyId, req.user?.sub ?? 'system');
  }

  @Patch('requests/:id/reject')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Reject a leave request' })
  @ApiQuery({ name: 'companyId', required: true })
  reject(@Param('id') id: string, @Query('companyId') companyId: string, @Request() req: any) {
    return this.service.rejectRequest(id, companyId, req.user?.sub ?? 'system');
  }

  @Patch('requests/:id/cancel')
  @Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
  @RequiresStaffTag('HR')
  @ApiOperation({ summary: 'Cancel a leave request' })
  @ApiQuery({ name: 'companyId', required: true })
  cancel(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.cancelRequest(id, companyId);
  }
}
