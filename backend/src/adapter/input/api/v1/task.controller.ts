import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req, ForbiddenException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { TaskServiceImpl } from '../../../../application/services/task.service.impl';
import { Roles } from '../../../../modules/decorators/roles.decorator';
import { RequiresModule } from '../../../../modules/decorators/requires-module.decorator';
import { ZodValidationPipe } from '../../../../modules/pipes/zod-validation.pipe';
import { CreateTaskSchema, UpdateTaskSchema, CreateTaskDTO, UpdateTaskDTO } from '@easy-books/shared';

@ApiTags('Tasks')
@ApiBearerAuth()
@Roles('STAFF', 'ACCOUNTANT', 'ADMIN')
@RequiresModule('WORKFLOW') // Standard and up
@Controller('api/v1/tasks')
export class TaskController {
  constructor(private readonly service: TaskServiceImpl) {}

  @Get()
  @ApiOperation({ summary: 'Get all tasks' })
  @ApiQuery({ name: 'companyId', required: true })
  findAll(@Query('companyId') companyId: string) {
    return this.service.findAll(companyId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a task by id' })
  @ApiQuery({ name: 'companyId', required: true })
  findOne(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.findOne(id, companyId);
  }

  @Get(':id/links')
  @ApiOperation({ summary: 'Everything connected to a job: quotations, purchases, bills, payments, people, documents, totals, timeline' })
  @ApiQuery({ name: 'companyId', required: true })
  links(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.links(id, companyId);
  }

  @Post()
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Create a task' })
  create(@Body(new ZodValidationPipe(CreateTaskSchema)) dto: CreateTaskDTO, @Req() req: any) {
    return this.service.create(dto, req.user?.email);
  }

  // No per-method @Roles override — STAFF actively uses this to change task
  // status from Communication.jsx's inline dropdown (updateTaskStatus), so it
  // must stay open to STAFF/ACCOUNTANT/ADMIN (the class-level default) even
  // though the full "edit task" form is hidden from STAFF in the frontend.
  @Put(':id')
  @ApiOperation({ summary: 'Update a task' })
  @ApiQuery({ name: 'companyId', required: true })
  update(
    @Param('id') id: string,
    @Query('companyId') companyId: string,
    @Body(new ZodValidationPipe(UpdateTaskSchema)) dto: UpdateTaskDTO,
    @Req() req: any,
  ) {
    // Staff move a job along (status, notes); what the job is, who it's for
    // and who does it are set by an accountant / admin.
    if (req.user?.role === 'STAFF') {
      const other = Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined && k !== 'status' && k !== 'notes');
      if (other.length) throw new ForbiddenException('Staff can change a job\'s status and notes only');
    }
    return this.service.update(id, companyId, dto);
  }

  @Delete(':id')
  @Roles('ACCOUNTANT', 'ADMIN')
  @ApiOperation({ summary: 'Delete a task' })
  @ApiQuery({ name: 'companyId', required: true })
  remove(@Param('id') id: string, @Query('companyId') companyId: string) {
    return this.service.remove(id, companyId);
  }
}
