import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ShadeCardService } from './shade-card.service';
import { CreateShadeCardEntryDto, UpdateShadeCardEntryDto } from './dto/shade-card.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

type ShadeActor = { _id: string; rolePermissions: string[] };

@Controller()
@UseGuards(JwtAuthGuard)
export class ShadeCardController {
  constructor(private service: ShadeCardService) {}

  @Get('shade-card/suggestions')
  suggestions(
    @Query('q') q: string,
    @Query('field') field: 'codeName' | 'area' | 'units',
  ) {
    if (!q || q.length < 1) return [];
    return this.service.suggestions(q, field ?? 'codeName');
  }

  @Get('projects/:projectId/shade-card')
  findByProject(@Param('projectId') projectId: string, @CurrentUser() actor: ShadeActor) {
    return this.service.findByProject(projectId, actor);
  }

  @Post('projects/:projectId/shade-card')
  create(
    @Param('projectId') projectId: string,
    @Body() dto: CreateShadeCardEntryDto,
    @CurrentUser() actor: ShadeActor,
  ) {
    return this.service.create(projectId, dto, actor);
  }

  @Patch('shade-card/:id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateShadeCardEntryDto,
    @CurrentUser() actor: ShadeActor,
  ) {
    return this.service.update(id, dto, actor);
  }

  @Delete('shade-card/:id')
  remove(@Param('id') id: string, @CurrentUser() actor: ShadeActor) {
    return this.service.remove(id, actor);
  }

  @Post('projects/:projectId/shade-card/reorder')
  reorder(
    @Param('projectId') projectId: string,
    @Body() body: { orderedIds: string[] },
    @CurrentUser() actor: ShadeActor,
  ) {
    return this.service.reorder(projectId, body.orderedIds, actor);
  }

  @Post('projects/:projectId/shade-card/send-approval')
  sendApproval(@Param('projectId') projectId: string, @CurrentUser() actor: ShadeActor) {
    return this.service.sendApproval(projectId, actor);
  }
}
