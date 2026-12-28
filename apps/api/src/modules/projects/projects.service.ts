import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Project, ProjectDocument } from './schemas/project.schema';
import { Task, TaskDocument } from '../tasks/schemas/task.schema';
import { User } from '../users/schemas/user.schema';
import { Role } from '../roles/schemas/role.schema';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { ChatGroupsService } from '../chat-groups/chat-groups.service';
import { HandoversService } from '../handovers/handovers.service';
import { ProjectAccessService } from '../../common/access/project-access.service';
import { PERMISSIONS, DEFAULT_STAGE_WEIGHTS } from '@ti/shared';


import { CreateProjectDto, UpdateProjectDto } from './dto/project.dto';
export { CreateProjectDto, UpdateProjectDto };

@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    @InjectModel(Task.name) private taskModel: Model<TaskDocument>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @InjectModel(User.name) private userModel: Model<any>,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @InjectModel(Role.name) private roleModel: Model<any>,
    private activityLog: ActivityLogService,
    private eventEmitter: EventEmitter2,
    private chatGroups: ChatGroupsService,
    @Inject(forwardRef(() => HandoversService))
    private handoversService: HandoversService,
    private access: ProjectAccessService,
  ) {}

  async findAll(user: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | null }) {
    const filter = this.access.projectScopeFilter(user);

    const projects = await this.projectModel
      .find(filter)
      .populate('client', 'name phone')
      .populate('currentStage', 'name order')
      .sort({ createdAt: -1 })
      .lean();

    const withProgress = await Promise.all(
      (projects as unknown as Array<Record<string, unknown>>).map(async (project) => ({
        ...project,
        progressPct: await this.computeProgress(project as unknown as ProgressInput),
      })),
    );
    return this.populateTeams(withProgress);
  }

  async findById(id: string, user: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | null }) {
    const filter: Record<string, unknown> = {
      _id: new Types.ObjectId(id),
      ...this.access.projectScopeFilter(user),
    };

    const project = await this.projectModel
      .findOne(filter)
      .populate('client', 'name phone email address')
      .populate('currentStage', 'name order')
      .lean() as unknown as Record<string, unknown> | null;

    if (!project) throw new NotFoundException('project.not_found');
    const [populated] = await this.populateTeams([project]);
    const progressPct = await this.computeProgress(project as unknown as ProgressInput);
    return { ...populated, progressPct };
  }

  private async populateTeams(projects: Record<string, unknown>[]) {
    const allTeamIds = projects.flatMap((p) => {
      const team = p.assignedTeam as unknown[];
      return (team ?? []).map((id) => String(id));
    });
    const uniqueIds = [...new Set(allTeamIds)].filter(Boolean);

    if (uniqueIds.length === 0) return projects;

    const users = await this.userModel
      .find({ _id: { $in: uniqueIds.map((id) => new Types.ObjectId(id)) } })
      .populate('department', 'name')
      .select('name email department role')
      .lean();

    const userMap = new Map(users.map((u) => [String((u as Record<string, unknown>)._id), u]));

    return projects.map((p) => ({
      ...p,
      assignedTeam: ((p.assignedTeam as unknown[]) ?? []).map(
        (id) => userMap.get(String(id)) ?? { _id: String(id) },
      ),
    }));
  }

  async getTeamCandidates(
    projectId: string,
    actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string | null },
  ) {
    const canManageTeam = actor.roleName === 'Department Head'
      ? actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_OWN)
      : actor.rolePermissions.includes(PERMISSIONS.PROJECTS_EDIT);
    if (!canManageTeam) throw new ForbiddenException('auth.insufficient_permissions');
    await this.access.assertAccess(projectId, actor);
    const project = await this.projectModel.findById(projectId).select('assignedTeam').lean() as { assignedTeam?: Types.ObjectId[] } | null;
    if (!project) throw new NotFoundException('project.not_found');

    const filter: Record<string, unknown> = {};
    if (actor.roleName === 'Department Head') {
      if (!actor.department || !Types.ObjectId.isValid(String(actor.department))) return [];
      const ownDepartment = new Types.ObjectId(String(actor.department));
      const assignedIds = project.assignedTeam ?? [];
      filter.department = ownDepartment;
      filter.$or = [
        { isActive: true },
        ...(assignedIds.length > 0 ? [{ _id: { $in: assignedIds } }] : []),
      ];
    } else {
      filter.isActive = true;
    }
    return this.userModel
      .find(filter)
      .populate('department', 'name')
      .select('_id name email department isActive')
      .sort({ name: 1 })
      .lean();
  }

  async updateTeam(
    projectId: string,
    requestedIds: string[],
    actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: string | null },
  ) {
    const canManageTeam = actor.roleName === 'Department Head'
      ? actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_OWN)
      : actor.rolePermissions.includes(PERMISSIONS.PROJECTS_EDIT);
    if (!canManageTeam) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    await this.access.assertAccess(projectId, actor);
    const project = await this.projectModel.findById(projectId).select('assignedTeam title').lean() as {
      assignedTeam?: Types.ObjectId[];
      title?: string;
    } | null;
    if (!project) throw new NotFoundException('project.not_found');

    let memberIds = [...new Set(requestedIds)].map((memberId) => new Types.ObjectId(memberId));
    if (actor.roleName === 'Department Head') {
      if (!actor.department || !Types.ObjectId.isValid(String(actor.department))) {
        throw new ForbiddenException('project.team_department_required');
      }
      const ownDepartment = new Types.ObjectId(String(actor.department));
      const existingTeam = project.assignedTeam ?? [];
      const requestedUsers = memberIds.length > 0
        ? await this.userModel.find({ _id: { $in: memberIds } }).select('_id department').lean()
        : [];
      if (requestedUsers.length !== memberIds.length || requestedUsers.some((user) =>
        !user.department || !new Types.ObjectId(String(user.department)).equals(ownDepartment),
      )) {
        throw new ForbiddenException('project.team_department_restricted');
      }
      const previouslyAssignedOwn = existingTeam.length > 0
        ? await this.userModel.find({ _id: { $in: existingTeam }, department: ownDepartment }).select('_id').lean()
        : [];
      const previousOwnIds = new Set(previouslyAssignedOwn.map((user) => String(user._id)));
      memberIds = [
        ...existingTeam.filter((member) => !previousOwnIds.has(String(member))),
        ...memberIds,
      ];
    }

    await this.projectModel.findByIdAndUpdate(projectId, { assignedTeam: memberIds });
    await this.chatGroups.autoCreateForProject(
      projectId,
      project.title ?? '',
      [actor._id, ...memberIds.map(String)],
      actor._id,
    ).catch(() => {});
    await this.activityLog.record({
      actor: actor._id,
      action: 'project.updated',
      entity: 'projects',
      entityId: projectId,
      metadata: { assignedTeam: memberIds.map(String) },
    });
    return this.findById(projectId, actor);
  }

  async create(dto: CreateProjectDto, actorId: string) {
    // The web form always sends firstStageId, but the API treats it as optional.
    // A project with no stage cannot progress (no stage history, no SLA clock), so
    // default to the first active department instead of silently creating one.
    let firstStageId = dto.firstStageId;
    if (!firstStageId) {
      const first = (await this.projectModel.db
        .model('Department')
        .findOne({ isActive: { $ne: false } })
        .sort({ order: 1 })
        .select('_id')
        .lean()) as { _id: Types.ObjectId } | null;
      firstStageId = first ? String(first._id) : undefined;
    }

    // Auto-include the department head of the first stage in the team
    const teamIds = new Set((dto.assignedTeamIds ?? []).map((id) => id));
    if (firstStageId) {
      const headIds = await this.findDeptHeadIds(firstStageId);
      headIds.forEach((hid) => teamIds.add(hid));
    }

    const project = await this.projectModel.create({
      client: new Types.ObjectId(dto.clientId),
      title: dto.title,
      currentStage: firstStageId ? new Types.ObjectId(firstStageId) : undefined,
      stageHistory: firstStageId
        ? [{ stage: new Types.ObjectId(firstStageId), enteredAt: new Date() }]
        : [],
      targetDate: dto.targetDate,
      assignedTeam: [...teamIds].map((id) => new Types.ObjectId(id)),
      requiresDrawing: dto.requiresDrawing ?? true,
      progressPct: 0,
      createdBy: new Types.ObjectId(actorId),
    });

    await this.activityLog.record({
      actor: actorId,
      action: 'project.created',
      entity: 'projects',
      entityId: String(project._id),
      metadata: { title: dto.title },
    });

    // Auto-create project chat group
    await this.chatGroups.autoCreateForProject(
      String(project._id),
      dto.title,
      [actorId, ...(dto.assignedTeamIds ?? [])],
      actorId,
    ).catch(() => {});

    return project;
  }

  async update(
    id: string,
    dto: UpdateProjectDto,
    actorId: string,
    userPermissions: string[],
    actor?: { _id: string; rolePermissions: string[]; roleName?: string; department?: string | null },
  ) {
    const project = await this.projectModel.findById(id);
    if (!project) throw new NotFoundException('project.not_found');

    const update: Record<string, unknown> = {};
    if (dto.title !== undefined) update.title = dto.title;
    if (dto.targetDate !== undefined) update.targetDate = dto.targetDate;
    if (dto.status !== undefined) update.status = dto.status;
    if (dto.stageWeights !== undefined) update.stageWeights = dto.stageWeights;
    if (dto.assignedTeamIds !== undefined) {
      if (actor?.roleName === 'Department Head') {
        await this.access.assertAccess(id, actor);
        if (!actor.department || !Types.ObjectId.isValid(String(actor.department))) {
          throw new ForbiddenException('project.team_department_required');
        }
        const ownDepartment = new Types.ObjectId(String(actor.department));
        const requestedIds = [...new Set(dto.assignedTeamIds)];
        const requestedObjectIds = requestedIds.map((userId) => new Types.ObjectId(userId));
        const requestedUsers = requestedObjectIds.length > 0
          ? await this.userModel.find({ _id: { $in: requestedObjectIds } }).select('_id department isActive').lean()
          : [];
        if (requestedUsers.length !== requestedObjectIds.length || requestedUsers.some((user) =>
          !user.department || !new Types.ObjectId(String(user.department)).equals(ownDepartment),
        )) {
          throw new ForbiddenException('project.team_department_restricted');
        }
        const previousTeam = (project.assignedTeam ?? []).map((member) => new Types.ObjectId(String(member)));
        const previousOwnUsers = previousTeam.length > 0
          ? await this.userModel.find({ _id: { $in: previousTeam }, department: ownDepartment }).select('_id').lean()
          : [];
        const previousOwnIds = new Set(previousOwnUsers.map((user) => String(user._id)));
        const otherDepartmentMembers = previousTeam.filter((member) => !previousOwnIds.has(String(member)));
        update.assignedTeam = [...otherDepartmentMembers, ...requestedObjectIds];
      } else {
        update.assignedTeam = dto.assignedTeamIds.map((memberId) => new Types.ObjectId(memberId));
      }
    }

    // When closing the project, mark the final open stage as completed so progress reaches 100%
    if (dto.status === 'completed') {
      const now = new Date();
      const openIdx = project.stageHistory.findIndex(
        (s) => s.stage.toString() === project.currentStage?.toString() && !s.completedAt,
      );
      if (openIdx !== -1) {
        project.stageHistory[openIdx].completedAt = now;
        await project.save();
      }
      const progressPct = await this.computeProgress(project);
      update.progressPct = progressPct;
      this.eventEmitter.emit('project.progress_updated', { projectId: id, progressPct });
    }

    await this.projectModel.findByIdAndUpdate(id, update);

    // Sync chat group members when team changes
    if (dto.assignedTeamIds !== undefined) {
      const proj = await this.projectModel.findById(id).lean() as unknown as { title: string };
      await this.chatGroups.autoCreateForProject(
        id,
        dto.title ?? proj?.title ?? '',
        [actorId, ...((update.assignedTeam as Types.ObjectId[]).map(String))],
        actorId,
      ).catch(() => {});
    }

    await this.activityLog.record({
      actor: actorId,
      action: 'project.updated',
      entity: 'projects',
      entityId: id,
      metadata: update,
    });

    return this.findById(id, { _id: actorId, rolePermissions: ['projects:read_all'] });
  }

  async deleteProject(id: string, actor: { _id: string; rolePermissions: string[] }) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('project.not_found');
    await this.access.assertAccess(id, actor);

    const projectId = new Types.ObjectId(id);
    const project = await this.projectModel.findById(projectId).select('_id').lean();
    if (!project) throw new NotFoundException('project.not_found');

    const relatedModels = [
      'TIDocument',
      'Handover',
      'Blocker',
      'Approval',
      'PurchaseItem',
      'ShadeCardEntry',
    ];
    const relatedRecords = await Promise.all([
      this.taskModel.exists({ project: projectId }),
      ...relatedModels.map((name) => this.projectModel.db.model(name).exists({ project: projectId })),
    ]);
    if (relatedRecords.some(Boolean)) {
      throw new ConflictException('project.delete_blocked_by_related_data');
    }

    const connection = this.projectModel.db;
    const chatGroupModel = connection.model('ChatGroup');
    const messageModel = connection.model('Message');
    const chatGroups = await chatGroupModel
      .find({ projectRef: projectId })
      .select('channel isAutoCreated')
      .lean() as unknown as Array<{ channel: string; isAutoCreated?: boolean }>;
    if (chatGroups.some((group) => group.isAutoCreated === false)) {
      throw new ConflictException('project.delete_blocked_by_related_data');
    }

    const channels = [...new Set([`project:${id}`, ...chatGroups.map((group) => group.channel)])];
    if (await messageModel.exists({ channel: { $in: channels } })) {
      throw new ConflictException('project.delete_blocked_by_related_data');
    }

    const clientMessageModel = connection.models.ClientMessage;
    if (clientMessageModel && await clientMessageModel.exists({ project: projectId })) {
      throw new ConflictException('project.delete_blocked_by_related_data');
    }

    // The project chat is auto-created infrastructure. Remove it only when it
    // contains no messages; operational records and audit history are retained.
    if (chatGroups.length > 0) {
      await chatGroupModel.deleteMany({ projectRef: projectId, isAutoCreated: true });
    }
    await this.userModel.updateMany(
      { assignedProjects: projectId },
      { $pull: { assignedProjects: projectId } },
    );
    const deleted = await this.projectModel.findByIdAndDelete(projectId);
    if (!deleted) throw new NotFoundException('project.not_found');

    await this.activityLog.record({
      actor: actor._id,
      action: 'project.deleted',
      entity: 'projects',
      entityId: id,
      metadata: { title: deleted.title },
    });

    return { success: true };
  }

  async advanceStage(
    projectId: string,
    nextStageId: string,
    actorId: string,
    userPermissions: string[],
    actorContext: { roleName?: string; department?: Types.ObjectId | string | null } = {},
  ) {
    if (!userPermissions.includes(PERMISSIONS.PROJECTS_ADVANCE_STAGE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    const actor = { _id: actorId, rolePermissions: userPermissions, ...actorContext };
    await this.access.assertAccess(projectId, actor);
    await this.assertHandoverTaskCompletion(projectId, actor);

    if (!userPermissions.includes(PERMISSIONS.PROJECTS_READ_ALL)) {
      throw new ForbiddenException('project.employee_must_request_stage_advance');
    }

    const project = await this.projectModel.findById(projectId);
    if (!project) throw new NotFoundException('project.not_found');
    if (project.status !== 'active') throw new BadRequestException('project.not_active');
    const fromStageId = project.currentStage?.toString();
    if (!fromStageId) throw new BadRequestException('project.stage_not_set');
    await this.assertNextDepartment(project, nextStageId);
    const result = await this.persistStageTransition(project, nextStageId, actorId);

    await this.handoversService.recordDirectStageAdvance({
      projectId,
      fromDepartmentId: fromStageId,
      toDepartmentId: nextStageId,
      actorId,
    });

    return result;
  }

  async requestStageAdvance(
    projectId: string,
    nextStageId: string,
    actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | null },
  ) {
    if (
      !actor.rolePermissions.includes(PERMISSIONS.PROJECTS_ADVANCE_STAGE) ||
      !actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_RAISE) ||
      actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL)
    ) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const project = await this.projectModel.findById(projectId);
    if (!project) throw new NotFoundException('project.not_found');
    if (project.status !== 'active') throw new BadRequestException('project.not_active');
    if (!project.currentStage) throw new BadRequestException('project.stage_not_set');
    await this.access.assertAccess(projectId, actor);
    if (
      actor.roleName !== 'Department Head' &&
      !(project.assignedTeam ?? []).some((member) => String(member) === actor._id)
    ) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const stageNames = await this.assertNextDepartment(project, nextStageId);
    await this.assertCustomerShadeCardIfDesignPurchase(
      project._id,
      stageNames.currentName,
      stageNames.nextName,
    );
    await this.assertHandoverTaskCompletion(projectId, actor);
    // Keep the existing request-stage gate for other staff roles that may
    // already be authorized to request an advance.
    if (actor.roleName && actor.roleName !== 'Employee' && actor.roleName !== 'Department Head') {
      const incompleteTask = await this.taskModel.findOne({
        project: project._id,
        department: project.currentStage,
        assignedTo: new Types.ObjectId(actor._id),
        status: { $ne: 'done' },
      }).select('_id').lean();
      if (incompleteTask) throw new BadRequestException('Complete the assigned tasks first.');
    }

    const handover = await this.handoversService.createStageAdvanceRequest({
      projectId,
      fromDepartmentId: String(project.currentStage),
      toDepartmentId: nextStageId,
      actor: {
        _id: actor._id,
        rolePermissions: actor.rolePermissions,
        ...(actor.roleName ? { roleName: actor.roleName } : {}),
        ...(actor.department ? { department: actor.department } : {}),
      },
    });
    return { success: true, requested: true, handoverId: String(handover._id) };
  }

  /** Task completion is checked server-side so direct requests cannot bypass the UI. */
  async getHandoverEligibility(
    projectId: string,
    actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | null },
  ) {
    await this.access.assertAccess(projectId, actor);
    return { eligible: !(await this.hasIncompleteHandoverTasks(projectId, actor)) };
  }

  async assertHandoverTaskCompletion(
    projectId: string,
    actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | null },
  ) {
    if (await this.hasIncompleteHandoverTasks(projectId, actor)) {
      throw new BadRequestException('Complete the assigned tasks first.');
    }
  }

  private async hasIncompleteHandoverTasks(
    projectId: string,
    actor: { _id: string; rolePermissions?: string[]; roleName?: string; department?: Types.ObjectId | string | null },
  ) {
    if (actor.rolePermissions?.includes(PERMISSIONS.PROJECTS_READ_ALL)) return false;
    // Treat older/internal callers without role metadata as the existing
    // employee-style request flow. Authenticated API callers always include roleName.
    if (actor.roleName && actor.roleName !== 'Employee' && actor.roleName !== 'Department Head') return false;
    const filter: Record<string, unknown> = {
      project: new Types.ObjectId(projectId),
      status: { $ne: 'done' },
    };
    if (actor.roleName !== 'Department Head') {
      filter.assignedTo = new Types.ObjectId(actor._id);
    } else {
      const department = actor.department;
      // Department references can be populated documents as well as IDs.
      const departmentId = department && typeof department === 'object' && !(department instanceof Types.ObjectId)
        ? String((department as { _id?: unknown; id?: unknown })._id ?? (department as { id?: unknown }).id ?? '')
        : department ? String(department) : '';
      if (!Types.ObjectId.isValid(departmentId)) return true;
      filter.department = new Types.ObjectId(departmentId);
    }
    return Boolean(await this.taskModel.findOne(filter).select('_id').lean());
  }

  async advanceStageFromHandover(
    projectId: string,
    fromStageId: string,
    toStageId: string,
    actor: { _id: string; rolePermissions: string[] },
  ) {
    if (
      !actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL) ||
      !actor.rolePermissions.includes(PERMISSIONS.PROJECTS_ADVANCE_STAGE)
    ) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const project = await this.projectModel.findById(projectId);
    if (!project) throw new NotFoundException('project.not_found');
    if (String(project.currentStage) === toStageId) {
      return { success: true, progressPct: project.progressPct };
    }
    if (String(project.currentStage) !== fromStageId) {
      throw new BadRequestException('handover.stage_advance_stale');
    }
    if (project.status !== 'active') throw new BadRequestException('project.not_active');

    await this.assertNextDepartment(project, toStageId);
    return this.persistStageTransition(project, toStageId, actor._id);
  }

  private async assertNextDepartment(project: ProjectDocument, nextStageId: string) {
    const departments = await this.projectModel.db
      .model('Department')
      .find({})
      .select('_id order isActive name')
      .sort({ order: 1 })
      .lean() as unknown as Array<{ _id: Types.ObjectId; isActive?: boolean; name?: string }>;
    const currentIndex = departments.findIndex(
      (department) => String(department._id) === String(project.currentStage),
    );
    if (currentIndex < 0) throw new BadRequestException('project.stage_not_set');
    const nextDepartment = departments
      .slice(currentIndex + 1)
      .find((department) => department.isActive !== false);
    if (!nextDepartment) throw new BadRequestException('project.final_stage');
    if (String(nextDepartment._id) !== nextStageId) {
      throw new BadRequestException('project.invalid_next_stage');
    }
    return {
      currentName: departments[currentIndex]?.name,
      nextName: nextDepartment.name,
    };
  }

  private async assertCustomerShadeCardIfDesignPurchase(
    projectId: Types.ObjectId,
    currentName?: string,
    nextName?: string,
  ) {
    if (currentName !== 'Design' || nextName !== 'Purchase') return;
    const approved = await this.projectModel.db.model('Approval').exists({
      project: projectId,
      kind: 'shade_card_customer',
      $or: [{ status: 'approved' }, { customerConfirmed: true }],
    });
    if (!approved) throw new BadRequestException('shade_card.customer_approval_required');
  }

  private async persistStageTransition(
    project: ProjectDocument,
    nextStageId: string,
    actorId: string,
  ) {
    const projectId = String(project._id);
    const now = new Date();
    const currentIdx = project.stageHistory.findIndex(
      (stage) => stage.stage.toString() === project.currentStage?.toString() && !stage.completedAt,
    );
    if (currentIdx !== -1) project.stageHistory[currentIdx].completedAt = now;

    project.stageHistory.push({ stage: new Types.ObjectId(nextStageId), enteredAt: now });
    project.currentStage = new Types.ObjectId(nextStageId);
    const progressPct = await this.computeProgress(project);
    project.progressPct = progressPct;

    // Auto-add dept head of next stage to the project team
    const nextHeadIds = await this.findDeptHeadIds(nextStageId);
    const existingTeam = new Set(project.assignedTeam.map((id) => id.toString()));
    for (const headId of nextHeadIds) {
      if (!existingTeam.has(headId)) {
        project.assignedTeam.push(new Types.ObjectId(headId));
      }
    }

    await project.save();

    await this.activityLog.record({
      actor: actorId,
      action: 'project.stage_changed',
      entity: 'projects',
      entityId: projectId,
      metadata: { nextStageId },
    });

    this.eventEmitter.emit('project.progress_updated', { projectId, progressPct });
    this.eventEmitter.emit('project.stage_changed', { projectId, nextStageId, progressPct });

    return { success: true, progressPct };
  }

  async raiseMobileHandover(
    projectId: string,
    dto: {
      fromDepartmentId: string;
      toDepartmentId: string;
      proofFileIds: string[];
      clientRequestId?: string;
      notes?: string;
    },
    actor: { _id: string; rolePermissions: string[]; roleName?: string; department?: Types.ObjectId | string | null },
  ) {
    if (!actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_RAISE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    await this.handoversService.assertProjectAccess(projectId, actor);

    if (!dto.proofFileIds?.length) throw new BadRequestException('handover.proof_required');

    if (dto.clientRequestId) {
      const existing = await this.handoversService.findByClientRequestId(
        projectId,
        dto.clientRequestId,
      );
      if (existing) {
        return { handover: existing, autoApproved: existing.status === 'accepted' };
      }
    }

    const project = await this.projectModel.findById(projectId);
    if (!project) throw new NotFoundException('project.not_found');
    if (project.status !== 'active') throw new BadRequestException('project.not_active');
    await this.assertHandoverTaskCompletion(projectId, actor);

    const departments = await this.projectModel.db
      .model('Department')
      .find({ isActive: { $ne: false } })
      .select('_id name order')
      .lean() as unknown as Array<{ _id: Types.ObjectId; order?: number }>;
    departments.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    const currentStageId = String(project.currentStage);
    if (currentStageId !== dto.fromDepartmentId) {
      throw new BadRequestException('handover.invalid_transition');
    }

    const currentIndex = departments.findIndex((department) => String(department._id) === currentStageId);
    const nextDepartment = departments[currentIndex + 1];
    if (!nextDepartment || String(nextDepartment._id) !== dto.toDepartmentId) {
      throw new BadRequestException('handover.invalid_transition');
    }
    await this.assertCustomerShadeCardIfDesignPurchase(
      project._id,
      (departments[currentIndex] as { name?: string }).name,
      (nextDepartment as { name?: string }).name,
    );

    const result = await this.handoversService.raiseFromMobile(
      { ...dto, projectId },
      actor,
    );
    if (result.autoApproved) {
      await this.advanceProjectForHandover(
        projectId,
        project,
        dto.fromDepartmentId,
        dto.toDepartmentId,
        actor._id,
      );
    }
    return result;
  }

  async approveMobileHandover(
    projectId: string,
    handoverId: string,
    actor: { _id: string; rolePermissions: string[] },
  ) {
    if (
      !actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_CONFIRM_FROM) ||
      !actor.rolePermissions.includes(PERMISSIONS.PROJECTS_ADVANCE_STAGE)
    ) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    await this.handoversService.assertProjectAccess(projectId, actor);
    const handover = await this.handoversService.approveFromMobile(projectId, handoverId, actor);
    const project = await this.projectModel.findById(projectId);
    if (!project) throw new NotFoundException('project.not_found');

    await this.advanceProjectForHandover(
      projectId,
      project,
      String(handover.fromDepartment),
      String(handover.toDepartment),
      actor._id,
    );
    return { success: true, progressPct: project.progressPct };
  }

  private async advanceProjectForHandover(
    projectId: string,
    project: ProjectDocument,
    fromStageId: string,
    toStageId: string,
    actorId: string,
  ) {
    if (project.status !== 'active') throw new BadRequestException('project.not_active');
    if (String(project.currentStage) !== fromStageId) {
      if (String(project.currentStage) === toStageId) return;
      throw new BadRequestException('handover.invalid_transition');
    }

    const now = new Date();
    const currentIndex = project.stageHistory.findIndex(
      (stage) => String(stage.stage) === fromStageId && !stage.completedAt,
    );
    if (currentIndex !== -1) project.stageHistory[currentIndex].completedAt = now;
    project.stageHistory.push({ stage: new Types.ObjectId(toStageId), enteredAt: now });
    project.currentStage = new Types.ObjectId(toStageId);
    project.progressPct = await this.computeProgress(project);
    await project.save();

    await this.activityLog.record({
      actor: actorId,
      action: 'project.stage_changed',
      entity: 'projects',
      entityId: projectId,
      metadata: { nextStageId: toStageId },
    });
    this.eventEmitter.emit('project.progress_updated', {
      projectId,
      progressPct: project.progressPct,
    });
  }

  // Errors reach ApprovalsService, which records them and allows a retry
  @OnEvent('stage_advance.approved', { suppressErrors: false })
  async onStageAdvanceApproved(payload: {
    projectId: string;
    nextStageId: string;
    approvedBy: string;
    approvedAt?: Date;
  }) {
    const project = await this.projectModel.findById(payload.projectId);
    if (!project) return;
    const alreadyAdvanced =
      String(project.currentStage) === payload.nextStageId ||
      (!!payload.approvedAt &&
        project.stageHistory.some(
          (e) => String(e.stage) === payload.nextStageId && e.enteredAt >= payload.approvedAt!,
        ));
    if (alreadyAdvanced) return;
    if (project.status !== 'active') throw new Error('project is not active');
    await this.assertNextDepartment(project, payload.nextStageId).catch(() => null);
    await this.persistStageTransition(project, payload.nextStageId, payload.approvedBy);
  }

  /** Find user IDs of all Department Heads assigned to the given department. */
  private async findDeptHeadIds(departmentId: string): Promise<string[]> {
    const deptHeadRole = await this.roleModel.findOne({ name: 'Department Head' }).select('_id').lean() as { _id: Types.ObjectId } | null;
    if (!deptHeadRole) return [];
    const heads = await this.userModel
      .find({ role: deptHeadRole._id, department: new Types.ObjectId(departmentId), isActive: { $ne: false } })
      .select('_id')
      .lean() as Array<{ _id: Types.ObjectId }>;
    return heads.map((h) => h._id.toString());
  }


  async getProgress(projectId: string, actor: { _id: string; rolePermissions: string[] }) {
    await this.access.assertAccess(projectId, actor);
    const project = await this.projectModel
      .findById(projectId)
      .populate('currentStage', 'name')
      .lean();

    if (!project) throw new NotFoundException('project.not_found');

    return {
      progressPct: await this.computeProgress(project as unknown as ProgressInput),
      currentStage: project.currentStage,
      stageHistory: project.stageHistory,
    };
  }

  async addAdditionalWork(
    projectId: string,
    dto: { description: string; amount: number; drawingRequired?: boolean },
    actor: { _id: string; rolePermissions: string[] },
  ) {
    await this.assertCanManageAdditionalWork(projectId, actor);
    const project = await this.projectModel.findByIdAndUpdate(
      projectId,
      {
        $push: {
          additionalWork: {
            description: dto.description,
            amount: dto.amount,
            notifiedClient: false,
            drawingRequired: dto.drawingRequired ?? false,
          },
        },
      },
      { new: true },
    );

    if (!project) throw new NotFoundException('project.not_found');

    await this.activityLog.record({
      actor: actor._id,
      action: 'project.additional_work_added',
      entity: 'projects',
      entityId: projectId,
      metadata: dto,
    });

    return project;
  }

  async updateAdditionalWork(
    projectId: string,
    workId: string,
    dto: { description: string; amount: number; drawingRequired?: boolean },
    actor: { _id: string; rolePermissions: string[] },
  ) {
    await this.assertCanManageAdditionalWork(projectId, actor);
    const project = await this.projectModel.findOneAndUpdate(
      { _id: projectId, 'additionalWork._id': new Types.ObjectId(workId) },
      {
        $set: {
          'additionalWork.$.description': dto.description,
          'additionalWork.$.amount': dto.amount,
          'additionalWork.$.drawingRequired': dto.drawingRequired ?? false,
        },
      },
      { new: true },
    );

    if (!project) throw new NotFoundException('additional_work.not_found');

    await this.activityLog.record({
      actor: actor._id,
      action: 'project.additional_work_updated',
      entity: 'projects',
      entityId: projectId,
      metadata: { workId, ...dto },
    });

    return project;
  }

  async deleteAdditionalWork(
    projectId: string,
    workId: string,
    actor: { _id: string; rolePermissions: string[] },
  ) {
    await this.assertCanManageAdditionalWork(projectId, actor);
    const project = await this.projectModel.findOneAndUpdate(
      { _id: projectId, 'additionalWork._id': new Types.ObjectId(workId) },
      { $pull: { additionalWork: { _id: new Types.ObjectId(workId) } } },
      { new: true },
    );

    if (!project) throw new NotFoundException('additional_work.not_found');

    await this.activityLog.record({
      actor: actor._id,
      action: 'project.additional_work_deleted',
      entity: 'projects',
      entityId: projectId,
      metadata: { workId },
    });

    return project;
  }

  private async assertCanManageAdditionalWork(
    projectId: string,
    actor: { _id: string; rolePermissions: string[] },
  ) {
    if (actor.rolePermissions.includes(PERMISSIONS.PROJECTS_EDIT)) return;

    const project = await this.projectModel
      .findOne({
        _id: new Types.ObjectId(projectId),
        assignedTeam: new Types.ObjectId(actor._id),
      })
      .select('_id')
      .lean();

    if (!project) throw new NotFoundException('project.not_found');
  }

  async recomputeProgress(projectId: string): Promise<number> {
    const project = await this.projectModel.findById(projectId);
    if (!project) return 0;

    const progressPct = await this.computeProgress(project);
    await this.projectModel.findByIdAndUpdate(projectId, { progressPct });
    this.eventEmitter.emit('project.progress_updated', { projectId, progressPct });
    return progressPct;
  }

  private async computeProgress(project: ProgressInput): Promise<number> {
    const configuredWeights = project.stageWeights instanceof Map
      ? Object.fromEntries(project.stageWeights)
      : project.stageWeights ?? {};
    const weights = Object.keys(configuredWeights).length
      ? configuredWeights
      : DEFAULT_STAGE_WEIGHTS;
    const completedIds = new Set(
      project.stageHistory
        .filter((stage) => Boolean(stage.completedAt))
        .map((stage) => String(stage.stage)),
    );
    const visitedIds = [...new Set(project.stageHistory.map((stage) => String(stage.stage)))];
    const departments = await this.projectModel.db
      .model('Department')
      .find({
        $or: [
          { isActive: { $ne: false } },
          { _id: { $in: visitedIds.map((stageId) => new Types.ObjectId(stageId)) } },
        ],
      })
      .select('name')
      .lean() as unknown as Array<{ _id: Types.ObjectId; name: string }>;

    const knownWeights = departments
      .map((department) => weights[department.name])
      .filter((weight): weight is number => Number.isFinite(weight) && weight > 0);
    const fallbackWeight = knownWeights.length
      ? knownWeights.reduce((sum, weight) => sum + weight, 0) / knownWeights.length
      : 1;
    const stageWeights = new Map(
      departments.map((department) => [
        String(department._id),
        Number.isFinite(weights[department.name]) && weights[department.name] > 0
          ? weights[department.name]
          : fallbackWeight,
      ]),
    );

    const totalWeight = [...stageWeights.values()].reduce((sum, weight) => sum + weight, 0);
    if (totalWeight === 0) return 0;

    const completedWeight = [...completedIds].reduce(
      (sum, stageId) => sum + (stageWeights.get(stageId) ?? 0),
      0,
    );
    return Math.max(0, Math.min(100, Math.round((completedWeight / totalWeight) * 100)));
  }
}

interface ProgressInput {
  stageHistory: Array<{ stage: Types.ObjectId | string; completedAt?: Date }>;
  stageWeights?: Map<string, number> | Record<string, number>;
}
