import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Role, RoleDocument } from './schemas/role.schema';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { SYSTEM_PERMISSIONS } from '@ti/shared';

const SYSTEM_SLUGS = new Set<string>(Object.values(SYSTEM_PERMISSIONS));

function sanitizePermissions(permissions: string[]): string[] {
  return permissions.filter((p) => !SYSTEM_SLUGS.has(p));
}

/**
 * Role endpoints take an untyped body, so nothing validated it: a missing
 * `permissions` crashed with a 500, and `...dto` was written straight to the
 * database, letting a caller set fields such as `isSystem`. Only `name` and
 * `permissions` are accepted, and both are type-checked.
 */
export function parseRoleInput(
  dto: { name?: unknown; permissions?: unknown },
  { requireAll }: { requireAll: boolean },
): { name?: string; permissions?: string[] } {
  const out: { name?: string; permissions?: string[] } = {};

  if (dto.name !== undefined || requireAll) {
    if (typeof dto.name !== 'string' || !dto.name.trim() || dto.name.length > 100) {
      throw new BadRequestException('role.name_invalid');
    }
    out.name = dto.name.trim();
  }
  if (dto.permissions !== undefined || requireAll) {
    if (!Array.isArray(dto.permissions) || !dto.permissions.every((p) => typeof p === 'string')) {
      throw new BadRequestException('role.permissions_invalid');
    }
    out.permissions = sanitizePermissions(dto.permissions as string[]);
  }
  return out;
}

@Injectable()
export class RolesService {
  constructor(
    @InjectModel(Role.name) private roleModel: Model<RoleDocument>,
    private activityLog: ActivityLogService,
  ) {}

  findAll() {
    return this.roleModel.find().lean();
  }

  async findById(id: string) {
    const role = await this.roleModel.findById(id).lean();
    if (!role) throw new NotFoundException('role.not_found');
    return role;
  }

  async create(dto: { name: string; permissions: string[] }, actorId: string) {
    const input = parseRoleInput(dto, { requireAll: true });
    const existing = await this.roleModel.findOne({ name: input.name });
    if (existing) throw new ConflictException('role.name_taken');

    const role = await this.roleModel.create({
      name: input.name,
      permissions: input.permissions,
      isSystem: false,
    });
    await this.activityLog.record({
      actor: actorId,
      action: 'role.created',
      entity: 'roles',
      entityId: String(role._id),
    });
    return role;
  }

  async update(id: string, dto: { name?: string; permissions?: string[] }, actorId: string) {
    const sanitized = parseRoleInput(dto, { requireAll: false });
    const role = await this.roleModel.findByIdAndUpdate(id, sanitized, { new: true });
    if (!role) throw new NotFoundException('role.not_found');
    await this.activityLog.record({
      actor: actorId,
      action: 'role.updated',
      entity: 'roles',
      entityId: id,
      metadata: sanitized,
    });
    return role;
  }

  async remove(id: string, actorId: string) {
    const role = await this.roleModel.findById(id);
    if (!role) throw new NotFoundException('role.not_found');
    if (role.isSystem) throw new BadRequestException('role.cannot_delete_system_role');

    await this.roleModel.findByIdAndDelete(id);
    await this.activityLog.record({
      actor: actorId,
      action: 'role.deleted',
      entity: 'roles',
      entityId: id,
    });
    return { success: true };
  }
}
