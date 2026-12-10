import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ShadeCardService } from './shade-card.service';
import { CreateShadeCardEntryDto, UpdateShadeCardEntryDto } from './dto/shade-card.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PERMISSIONS } from '@ti/shared';

@Controller()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ShadeCardController {
  constructor(private service: ShadeCardService) {}

  @Get('shade-card/suggestions')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  suggestions(
    @Query('q') q: string,
    @Query('field') field: 'codeName' | 'area' | 'units',
  ) {
    if (!q || q.length < 1) return [];
    return this.service.suggestions(q, field ?? 'codeName');
  }

  @Get('projects/:projectId/shade-card')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  findByProject(
    @Param('projectId') projectId: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.findByProject(projectId, actor);
  }

  @Post('projects/:projectId/shade-card')
  @RequirePermissions(PERMISSIONS.PURCHASE_ITEMS_ADD)
  create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateShadeCardEntryDto,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.create(projectId, dto, actor);
  }

  @Patch('shade-card/:id')
  @RequirePermissions(PERMISSIONS.PURCHASE_ITEMS_ADD)
  update(
    @Param('id') id: string,
    @Body() dto: UpdateShadeCardEntryDto,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.update(id, dto, actor);
  }

  @Delete('shade-card/:id')
  @RequirePermissions(PERMISSIONS.PURCHASE_ITEMS_ADD)
  remove(
    @Param('id') id: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.remove(id, actor);
  }

  @Post('projects/:projectId/shade-card/reorder')
  @RequirePermissions(PERMISSIONS.PURCHASE_ITEMS_ADD)
  reorder(
    @Param('projectId') projectId: string,
    @Body() body: { orderedIds: string[] },
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.reorder(projectId, body.orderedIds, actor);
  }

  @Get('projects/:projectId/shade-card/workflow')
  @RequirePermissions(PERMISSIONS.PROJECTS_READ_OWN)
  workflow(
    @Param('projectId') projectId: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.getWorkflow(projectId, actor);
  }

  @Post('projects/:projectId/shade-card/submit-md')
  @RequirePermissions(PERMISSIONS.PURCHASE_ITEMS_ADD)
  submitMdReview(
    @Param('projectId') projectId: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.submitMdReview(projectId, actor);
  }

  @Post('projects/:projectId/shade-card/send-approval')
  @RequirePermissions(PERMISSIONS.PURCHASE_ITEMS_ADD)
  sendApproval(
    @Param('projectId') projectId: string,
    @CurrentUser() actor: { _id: string; rolePermissions: string[] },
  ) {
    return this.service.sendApproval(projectId, actor);
  }
}
