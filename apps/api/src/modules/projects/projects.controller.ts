import { Controller, Get, Post, Patch, Delete, Body, Param, UseGuards } from '@nestjs/common';
import { ProjectsService, CreateProjectDto, UpdateProjectDto } from './projects.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PERMISSIONS } from '@ti/shared';

@Controller('projects')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ProjectsController {
  constructor(private service: ProjectsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  findAll(@CurrentUser() user: { _id: string; rolePermissions: string[]; roleName?: string; department?: string }) {
    return this.service.findAll(user);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  findOne(
    @Param('id') id: string,
    @CurrentUser() user: { _id: string; rolePermissions: string[]; roleName?: string; department?: string },
  ) {
    return this.service.findById(id, user);
  }

  @Get(':id/progress')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  getProgress(
    @Param('id') id: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.getProgress(id, actor);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.PROJECTS_CREATE)
  create(@Body() dto: CreateProjectDto, @CurrentUser() actor: { _id: string }) {
    return this.service.create(dto, actor._id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.PROJECTS_EDIT)
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
    @CurrentUser() actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string | null },
  ) {
    return this.service.update(id, dto, actor._id, actor.rolePermissions, actor);
  }

  @Get(':id/team-candidates')
  getTeamCandidates(
    @Param('id') id: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string | null },
  ) {
    return this.service.getTeamCandidates(id, actor);
  }

  @Patch(':id/team')
  updateTeam(
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
    @CurrentUser() actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string | null },
  ) {
    return this.service.updateTeam(id, dto.assignedTeamIds ?? [], actor);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.PROJECTS_EDIT, PERMISSIONS.PROJECTS_READ_ALL)
  delete(
    @Param('id') id: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.deleteProject(id, actor);
  }

  @Post(':id/advance-stage')
  @RequirePermissions(PERMISSIONS.PROJECTS_ADVANCE_STAGE)
  advanceStage(
    @Param('id') id: string,
    @Body() dto: { nextStageId: string },
    @CurrentUser() actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string },
  ) {
    return this.service.advanceStage(id, dto.nextStageId, actor._id, actor.rolePermissions, actor);
  }

  @Post(':id/request-stage-advance')
  @RequirePermissions(PERMISSIONS.PROJECTS_ADVANCE_STAGE)
  requestStageAdvance(
    @Param('id') id: string,
    @Body() dto: { nextStageId: string },
    @CurrentUser() actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string },
  ) {
    return this.service.requestStageAdvance(id, dto.nextStageId, actor);
  }

  @Get(':id/handover-eligibility')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  getHandoverEligibility(
    @Param('id') id: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string },
  ) {
    return this.service.getHandoverEligibility(id, actor);
  }

  @Post(':id/mobile-handovers')
  @RequirePermissions(PERMISSIONS.HANDOVERS_RAISE)
  raiseMobileHandover(
    @Param('id') id: string,
    @Body()
    dto: {
      fromDepartmentId: string;
      toDepartmentId: string;
      proofFileIds: string[];
      clientRequestId?: string;
      notes?: string;
    },
    @CurrentUser() actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string },
  ) {
    return this.service.raiseMobileHandover(id, dto, actor);
  }

  @Post(':id/mobile-handovers/:handoverId/approve')
  @RequirePermissions(PERMISSIONS.HANDOVERS_CONFIRM_FROM, PERMISSIONS.PROJECTS_ADVANCE_STAGE)
  approveMobileHandover(
    @Param('id') id: string,
    @Param('handoverId') handoverId: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.approveMobileHandover(id, handoverId, actor);
  }

  @Post(':id/additional-work')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  addAdditionalWork(
    @Param('id') id: string,
    @Body() dto: { description: string; amount: number; drawingRequired?: boolean },
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.addAdditionalWork(id, dto, actor);
  }

  @Patch(':id/additional-work/:workId')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  updateAdditionalWork(
    @Param('id') id: string,
    @Param('workId') workId: string,
    @Body() dto: { description: string; amount: number; drawingRequired?: boolean },
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.updateAdditionalWork(id, workId, dto, actor);
  }

  @Delete(':id/additional-work/:workId')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  deleteAdditionalWork(
    @Param('id') id: string,
    @Param('workId') workId: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.deleteAdditionalWork(id, workId, actor);
  }
}
