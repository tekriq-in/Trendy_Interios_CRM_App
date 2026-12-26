import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Blocker, BlockerDocument } from './schemas/blocker.schema';
import { Project, ProjectDocument } from '../projects/schemas/project.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { PERMISSIONS } from '@ti/shared';
import { ProjectAccessService } from '../../common/access/project-access.service';

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

@Injectable()
export class BlockersService {
  constructor(
    @InjectModel(Blocker.name) private blockerModel: Model<BlockerDocument>,
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Role.name) private roleModel: Model<RoleDocument>,
    private activityLog: ActivityLogService,
    private eventEmitter: EventEmitter2,
    private access: ProjectAccessService,
  ) {}

  async findAll(
    user: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | null },
    status?: string,
  ) {
    const hasReadAll = user.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL);
    const filter: Record<string, unknown> = {};
    if (status) filter.status = status;

    if (!hasReadAll) {
      const visibility: Record<string, unknown>[] = [{ resolver: new Types.ObjectId(user._id) }];
      if (user.roleName === 'Department Head' && user.department && Types.ObjectId.isValid(String(user.department))) {
        // Blockers do not store a separate department or task reference. The
        // raising employee's existing department relationship identifies the
        // responsible department without changing blocker records or workflows.
        const employees = await this.userModel
          .find({ department: new Types.ObjectId(String(user.department)) })
          .select('_id')
          .lean();
        const employeeIds = employees.map((employee) => employee._id);
        if (employeeIds.length > 0) visibility.push({ raisedBy: { $in: employeeIds } });
      } else {
        const projects = await this.projectModel
          .find({ assignedTeam: new Types.ObjectId(user._id) })
          .select('_id')
          .lean();
        const projectIds = projects.map((project) => project._id);
        if (projectIds.length > 0) visibility.push({ project: { $in: projectIds } });
      }
      Object.assign(filter, { $or: visibility });
    }

    const blockers = await this.blockerModel
      .find(filter)
      .populate('project', 'title currentStage')
      .populate('raisedBy', 'name')
      .populate('resolver', 'name')
      .sort({ createdAt: -1 })
      .lean() as Array<Record<string, unknown> & {
        _id: Types.ObjectId;
        raisedBy: Types.ObjectId | { _id: Types.ObjectId } | null;
        resolver?: Types.ObjectId | { _id: Types.ObjectId };
      }>;
    return Promise.all(blockers.map(async (blocker) => {
      if (blocker.resolver) return blocker;
      // A populated reference is null when its user record has been removed.
      // Keep the blocker visible instead of failing the entire list response.
      if (!blocker.raisedBy) return blocker;
      const raisedById = typeof blocker.raisedBy === 'object' && '_id' in blocker.raisedBy
        ? String(blocker.raisedBy._id)
        : String(blocker.raisedBy);
      const resolver = await this.findNextAuthority(raisedById);
      return resolver ? { ...blocker, resolver: { _id: resolver } } : blocker;
    }));
  }

  async raise(
    dto: { projectId: string; title: string; description?: string; type: string; clientRequestId?: string },
    actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | null },
  ) {
    if (!actor.rolePermissions.includes(PERMISSIONS.BLOCKERS_RAISE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    await this.access.assertAccess(dto.projectId, actor);
    const resolverId = await this.findNextAuthority(actor._id);

    if (dto.clientRequestId) {
      const existing = await this.blockerModel.findOne({
        clientRequestId: dto.clientRequestId,
        raisedBy: new Types.ObjectId(actor._id),
        resolver: resolverId,
      });
      if (existing) return existing;
    }

    let blocker: BlockerDocument;
    try {
      blocker = await this.blockerModel.create({
        project: new Types.ObjectId(dto.projectId),
        raisedBy: new Types.ObjectId(actor._id),
        resolver: resolverId,
        title: dto.title,
        description: dto.description,
        type: dto.type,
        clientRequestId: dto.clientRequestId,
        createdBy: new Types.ObjectId(actor._id),
      });
    } catch (error) {
      if (dto.clientRequestId && isDuplicateKeyError(error)) {
        const existing = await this.blockerModel.findOne({
          clientRequestId: dto.clientRequestId,
          raisedBy: new Types.ObjectId(actor._id),
        });
        if (existing) return existing;
      }
      throw error;
    }

    await this.activityLog.record({
      actor: actor._id,
      action: 'blocker.raised',
      entity: 'blockers',
      entityId: String(blocker._id),
      metadata: { type: dto.type },
    });

    this.eventEmitter.emit('blocker.raised', {
      blockerId: String(blocker._id),
      projectId: dto.projectId,
      title: dto.title,
      type: dto.type,
      raisedBy: actor._id,
      resolverId: resolverId ? String(resolverId) : undefined,
    });

    return blocker;
  }

  async triggerSla(id: string, actor: { _id: string; rolePermissions: string[] }) {
    if (!actor.rolePermissions.includes(PERMISSIONS.BLOCKERS_TRIGGER_SLA)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    await this.assertBlockerAccess(id, actor);

    const blocker = await this.blockerModel.findByIdAndUpdate(
      id,
      {
        status: 'sla_triggered',
        slaTriggeredAt: new Date(),
        slaTriggeredBy: new Types.ObjectId(actor._id),
      },
      { new: true },
    );
    if (!blocker) throw new NotFoundException('blocker.not_found');

    await this.activityLog.record({
      actor: actor._id,
      action: 'blocker.sla_triggered',
      entity: 'blockers',
      entityId: id,
    });

    return blocker;
  }

  async resolve(id: string, actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | { _id?: string; id?: string } | null }) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('blocker.not_found');
    const existing = await this.blockerModel.findById(id).select('project raisedBy resolver status').lean() as {
      project: Types.ObjectId;
      raisedBy: Types.ObjectId;
      resolver?: Types.ObjectId;
      status: string;
    } | null;
    if (!existing) throw new NotFoundException('blocker.not_found');
    const project = typeof this.projectModel.findById === 'function'
      ? await this.projectModel.findById(existing.project).select('currentStage').lean() as { currentStage?: Types.ObjectId } | null
      : null;
    const blockerDepartmentId = project?.currentStage ? String(project.currentStage) : undefined;
    const actorDepartmentId = actor.department ? String(actor.department) : undefined;

    const isDesignatedResolver = !!existing.resolver
      && new Types.ObjectId(String(existing.resolver)).equals(new Types.ObjectId(actor._id));
    const isGlobalAuthority = actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL);
    const isDepartmentHead = actor.roleName === 'Department Head'
      && !!blockerDepartmentId && !!actorDepartmentId && blockerDepartmentId === actorDepartmentId;

    if (!isDesignatedResolver && !actor.rolePermissions.includes(PERMISSIONS.BLOCKERS_RESOLVE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    if (!isDesignatedResolver && !isGlobalAuthority && !isDepartmentHead) {
      throw new ForbiddenException('blocker.not_assigned_to_resolver');
    }
    if (existing.status === 'resolved') throw new ForbiddenException('blocker.already_resolved');

    const blocker = await this.blockerModel.findByIdAndUpdate(
      id,
      { status: 'resolved', resolvedAt: new Date(), resolvedBy: new Types.ObjectId(actor._id) },
      { new: true },
    );
    if (!blocker) throw new NotFoundException('blocker.not_found');

    await this.activityLog.record({
      actor: actor._id,
      action: 'blocker.resolved',
      entity: 'blockers',
      entityId: id,
    });

    return blocker;
  }

  private async findNextAuthority(reporterId: string): Promise<Types.ObjectId | undefined> {
    const reporter = await this.userModel
      .findById(reporterId)
      .select('reportsTo department role')
      .populate('role', 'name')
      .lean() as { reportsTo?: Types.ObjectId; department?: Types.ObjectId; role?: { name?: string } | Types.ObjectId } | null;
    if (!reporter) return undefined;

    const roleName = reporter.role && typeof reporter.role === 'object' && 'name' in reporter.role
      ? reporter.role.name
      : '';
    if (roleName === 'Employee' && reporter.department) {
      const headRole = await this.roleModel.findOne({ name: 'Department Head' }).select('_id').lean() as { _id: Types.ObjectId } | null;
      if (!headRole) return undefined;
      const departmentHead = await this.userModel.findOne({
        department: reporter.department,
        role: headRole._id,
        isActive: true,
      }).select('_id').lean() as { _id: Types.ObjectId } | null;
      if (departmentHead && !new Types.ObjectId(String(departmentHead._id)).equals(new Types.ObjectId(reporterId))) {
        return departmentHead._id;
      }
      return undefined;
    }

    if (reporter.reportsTo && !new Types.ObjectId(String(reporter.reportsTo)).equals(new Types.ObjectId(reporterId))) {
      const manager = await this.userModel.findOne({ _id: reporter.reportsTo, isActive: true }).select('_id').lean() as { _id: Types.ObjectId } | null;
      if (manager && !new Types.ObjectId(String(manager._id)).equals(new Types.ObjectId(reporterId))) return manager._id;
    }
    return undefined;
  }

  /** The blocker must exist and belong to a project the actor can see (404 otherwise). */
  private async assertBlockerAccess(id: string, actor: { _id: string; rolePermissions: string[] }) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('blocker.not_found');
    const existing = await this.blockerModel.findById(id).select('project').lean();
    if (!existing) throw new NotFoundException('blocker.not_found');
    await this.access.assertAccess(String(existing.project), actor);
  }
}
