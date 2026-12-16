import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UsersService, CreateUserDto, ResetPasswordDto, UpdateUserDto } from './users.service';
import { PERMISSIONS } from '@ti/shared';

@Controller('users')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class UsersController {
  constructor(private usersService: UsersService) {}

  @Get('me')
  getMe(@CurrentUser() currentUser: { sub: string }) {
    return this.usersService.findById(currentUser.sub);
  }

  // Lightweight endpoint — any logged-in user can fetch colleagues for chat
  @Get('for-chat')
  findForChat() {
    return this.usersService.findAll({ isActive: true }).then((users) =>
      users.map((u) => ({ _id: u._id, name: u.name, email: u.email, department: u.department ?? null })),
    );
  }

  @Get('for-dashboard')
  @RequirePermissions(PERMISSIONS.DASHBOARD_VIEW)
  findForDashboard(@CurrentUser() actor: { _id: string; rolePermissions: string[] }) {
    return this.usersService.findForDashboard(actor);
  }

  @Get()
  @RequirePermissions(PERMISSIONS.USERS_READ)
  findAll(
    @Query('departmentId') departmentId: string | undefined,
    @Query('isActive') isActive: string | undefined,
    @CurrentUser() actor: { _id: string; roleName?: string; department?: string | null; reportsTo?: string | null },
  ) {
    return this.usersService.findAll({
      departmentId,
      isActive: isActive !== undefined ? isActive === 'true' : undefined,
    }, actor);
  }

  @Get('org-chart')
  @RequirePermissions(PERMISSIONS.USERS_READ)
  getOrgChart(@CurrentUser() actor: { _id: string; roleName?: string; department?: string | null }) {
    return this.usersService.getOrgChart(actor);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.USERS_READ)
  findOne(
    @Param('id') id: string,
    @CurrentUser() actor: { _id: string; roleName?: string; department?: string | null },
  ) {
    return this.usersService.findById(id, actor);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.USERS_CREATE)
  create(
    @Body() dto: CreateUserDto,
    @CurrentUser() actor: { _id: string; roleName?: string; department?: string | null },
  ) {
    return this.usersService.create(dto, actor._id, actor);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.USERS_EDIT)
  update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() actor: { _id: string },
  ) {
    return this.usersService.update(id, dto, actor._id);
  }

  @Post(':id/reset-password')
  @RequirePermissions(PERMISSIONS.USERS_RESET_PASSWORD)
  resetPassword(
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
    @CurrentUser() actor: { _id: string },
  ) {
    return this.usersService.resetPassword(id, dto, actor._id);
  }

  @Patch(':id/deactivate')
  @RequirePermissions(PERMISSIONS.USERS_DELETE)
  @HttpCode(HttpStatus.OK)
  deactivate(@Param('id') id: string, @CurrentUser() actor: { _id: string }) {
    return this.usersService.deactivate(id, actor._id);
  }

  @Delete()
  @RequirePermissions(PERMISSIONS.USERS_DELETE)
  @HttpCode(HttpStatus.OK)
  deleteAllPermanently(
    @Body('confirm') confirmation: string,
    @CurrentUser() actor: { _id: string },
  ) {
    return this.usersService.deleteAllPermanently(confirmation, actor._id);
  }
}
