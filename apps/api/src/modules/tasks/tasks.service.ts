import { BadRequestException, Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Task, TaskDocument } from './schemas/task.schema';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { PERMISSIONS } from '@ti/shared';
import { ProjectAccessService } from '../../common/access/project-access.service';
import { Project, ProjectDocument } from '../projects/schemas/project.schema';
import { User, UserDocument } from '../users/schemas/user.schema';

type TaskActor = {
  _id: string;
  rolePermissions: string[];
  roleName?: string;
  department?: string | Types.ObjectId | { _id?: string; id?: string } | null;
};

@Injectable()
export class TasksService {
  constructor(
    @InjectModel(Task.name) private taskModel: Model<TaskDocument>,
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    private activityLog: ActivityLogService,
    private eventEmitter: EventEmitter2,
    private access: ProjectAccessService,
  ) {}

  async findTaskAssignees(
    projectId: string,
    departmentId: string,
    actor: TaskActor,
  ) {
    if (!Types.ObjectId.isValid(projectId)) throw new NotFoundException('project.not_found');
    if (!Types.ObjectId.isValid(departmentId)) throw new BadRequestException('task.department_invalid');

    const actorDepartmentId = this.getDepartmentId(actor.department);
    if (actor.roleName === 'Department Head' && actorDepartmentId !== departmentId) {
      throw new ForbiddenException('task.department_not_allowed');
    }

    // Use the same project scope for listing, detail access, and assignment.
    const projectFilter: Record<string, unknown> = {
      _id: new Types.ObjectId(projectId),
      ...this.access.projectScopeFilter({ ...actor, department: actorDepartmentId }),
    };
    const project = await this.projectModel.findOne(projectFilter).select('assignedTeam').lean();
    if (!project) throw new NotFoundException('project.not_found');
    const assignedTeam = project.assignedTeam ?? [];
    if (assignedTeam.length === 0) return [];

    return this.userModel
      .find({
        _id: { $in: assignedTeam },
        department: new Types.ObjectId(departmentId),
        isActive: true,
      })
      .select('_id name email')
      .sort({ name: 1 })
      .lean();
  }

  async findByProject(projectId: string, user: TaskActor) {
    // Employees may only open projects they are assigned to (answers 404 otherwise).
    await this.access.assertAccess(projectId, { ...user, department: this.getDepartmentId(user.department) });
    const hasReadAll = user.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL);
    const filter: Record<string, unknown> = { project: new Types.ObjectId(projectId) };
    if (!hasReadAll) {
      filter.assignedTo = new Types.ObjectId(user._id);
    }
    return this.taskModel
      .find(filter)
      .populate('assignedTo', 'name email')
      .populate('department', 'name')
      .lean();
  }

  async create(
    projectId: string,
    dto: {
      title: string;
      description?: string;
      departmentId: string;
      assignedToId: string;
      dueDate?: Date;
      offlineCreatedAt?: Date;
      photoIds?: string[];
    },
    actor: TaskActor,
  ) {
    const actorId = actor._id;
    const actorDepartmentId = this.getDepartmentId(actor.department);
    await this.access.assertAccess(projectId, { ...actor, department: actorDepartmentId });
    if (actor.roleName === 'Department Head' && actorDepartmentId !== dto.departmentId) {
      throw new ForbiddenException('task.department_not_allowed');
    }
    if (!Types.ObjectId.isValid(dto.departmentId) || !Types.ObjectId.isValid(dto.assignedToId)) {
      throw new BadRequestException('task.assignee_not_in_project_department');
    }
    const project = await this.projectModel.findById(projectId).select('assignedTeam').lean();
    const assignedTeam = project?.assignedTeam ?? [];
    const assignedToObjectId = new Types.ObjectId(dto.assignedToId);
    const photoIds = dto.photoIds ?? [];
    if (!Array.isArray(photoIds) || !photoIds.every((photoId) => Types.ObjectId.isValid(photoId))) {
      throw new BadRequestException('validation.invalid_id');
    }
    const eligibleAssignee = assignedTeam.some((userId) => String(userId) === String(assignedToObjectId))
      ? await this.userModel.exists({
        _id: assignedToObjectId,
        department: new Types.ObjectId(dto.departmentId),
        isActive: true,
      })
      : null;
    if (!eligibleAssignee) throw new BadRequestException('task.assignee_not_in_project_department');

    const task = await this.taskModel.create({
      project: new Types.ObjectId(projectId),
      department: new Types.ObjectId(dto.departmentId),
      title: dto.title,
      description: dto.description,
      assignedTo: new Types.ObjectId(dto.assignedToId),
      dueDate: dto.dueDate,
      photos: photoIds.map((photoId) => new Types.ObjectId(photoId)),
      offlineCreatedAt: dto.offlineCreatedAt,
      createdBy: new Types.ObjectId(actorId),
    });

    await this.activityLog.record({
      actor: actorId,
      action: 'task.created',
      entity: 'tasks',
      entityId: String(task._id),
    });

    this.eventEmitter.emit('task.created', { projectId, taskId: String(task._id) });

    return task;
  }

  private getDepartmentId(department: TaskActor['department']): string | undefined {
    if (typeof department === 'string') return department;
    if (department instanceof Types.ObjectId) return department.toHexString();
    if (department && typeof department === 'object') {
      const id = department._id ?? department.id;
      return id ? String(id) : undefined;
    }
    return undefined;
  }

  async update(
    id: string,
    dto: { title?: string; status?: string; assignedToId?: string; dueDate?: Date; photoId?: string },
    actor: TaskActor,
  ) {
    const task = await this.taskModel.findById(id);
    if (!task) throw new NotFoundException('task.not_found');
    // Having tasks:edit is not enough: the task must belong to a project the actor can see.
    await this.access.assertAccess(String(task.project), { ...actor, department: this.getDepartmentId(actor.department) });

    const isAssigned = task.assignedTo.toString() === actor._id;
    // Status changes and photos are work actions and belong to the current
    // assignee. Initial photos are attached atomically through task creation.
    if ((dto.status !== undefined || dto.photoId !== undefined) && !isAssigned) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const canEdit = actor.rolePermissions.includes(PERMISSIONS.TASKS_EDIT);

    if (!canEdit) throw new ForbiddenException('auth.insufficient_permissions');

    // Otherwise the assignee-only rule above could be bypassed by first
    // reassigning someone else's task to yourself.
    if (dto.assignedToId !== undefined && dto.assignedToId !== task.assignedTo.toString() && !isAssigned) {
      const isOwnDepartmentHead =
        actor.roleName === 'Department Head' &&
        String(task.department) === this.getDepartmentId(actor.department);
      const canReassign =
        actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL) ||
        actor.roleName === 'MD' ||
        actor.roleName === 'GM' ||
        isOwnDepartmentHead;
      if (!canReassign) throw new ForbiddenException('auth.insufficient_permissions');
    }

    const update: Record<string, unknown> = {};
    if (dto.title !== undefined) {
      const title = dto.title.trim();
      if (!title) throw new BadRequestException('task.title_required');
      update.title = title;
    }
    if (dto.status !== undefined) {
      update.status = dto.status;
      if (dto.status === 'done') update.completedAt = new Date();
    }
    if (dto.assignedToId !== undefined) update.assignedTo = new Types.ObjectId(dto.assignedToId);
    if (dto.dueDate !== undefined) update.dueDate = dto.dueDate;
    if (dto.photoId !== undefined) {
      await this.taskModel.findByIdAndUpdate(id, {
        $addToSet: { photos: new Types.ObjectId(dto.photoId) },
      });
    }

    const updated = await this.taskModel.findByIdAndUpdate(id, update, { new: true });

    await this.activityLog.record({
      actor: actor._id,
      action: 'task.updated',
      entity: 'tasks',
      entityId: id,
      metadata: update,
    });

    if (dto.status === 'done') {
      this.eventEmitter.emit('task.completed', {
        projectId: task.project.toString(),
        taskId: id,
      });
    }

    return updated;
  }

  async remove(id: string, actor: TaskActor) {
    if (!actor.rolePermissions.includes(PERMISSIONS.TASKS_DELETE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    const existing = await this.taskModel.findById(id).select('project').lean();
    if (!existing) throw new NotFoundException('task.not_found');
    await this.access.assertAccess(String(existing.project), { ...actor, department: this.getDepartmentId(actor.department) });
    const task = await this.taskModel.findByIdAndDelete(id);
    if (!task) throw new NotFoundException('task.not_found');

    await this.activityLog.record({
      actor: actor._id,
      action: 'task.deleted',
      entity: 'tasks',
      entityId: id,
    });

    return { success: true };
  }
}
