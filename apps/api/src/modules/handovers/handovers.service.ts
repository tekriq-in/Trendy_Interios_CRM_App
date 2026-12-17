import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Handover, HandoverDocument } from './schemas/handover.schema';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { PERMISSIONS } from '@ti/shared';
import { ProjectAccessService, type Actor } from '../../common/access/project-access.service';
import { ProjectsService } from '../projects/projects.service';
import { isHrRole } from '../../common/auth/role.utils';

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

const CLIENT_REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * The handover endpoints take an untyped body (no DTO), so the ValidationPipe
 * never checks it. Without this, a non-string `clientRequestId` such as
 * `{"$ne":null}` reached a Mongo query, and a non-array `proofFileIds` crashed
 * with a 500. A missing `proofFileIds` is left to the existing
 * `handover.proof_required` rule.
 */
export function assertValidRaiseInput(dto: {
  projectId: unknown;
  fromDepartmentId: unknown;
  toDepartmentId: unknown;
  proofFileIds?: unknown;
  notes?: unknown;
  clientRequestId?: unknown;
}): void {
  const isId = (v: unknown): boolean => typeof v === 'string' && Types.ObjectId.isValid(v);

  if (![dto.projectId, dto.fromDepartmentId, dto.toDepartmentId].every(isId)) {
    throw new BadRequestException('validation.invalid_id');
  }
  if (dto.proofFileIds !== undefined && dto.proofFileIds !== null) {
    if (!Array.isArray(dto.proofFileIds) || !dto.proofFileIds.every(isId)) {
      throw new BadRequestException('validation.invalid_id');
    }
  }
  if (dto.clientRequestId !== undefined) {
    if (typeof dto.clientRequestId !== 'string' || !CLIENT_REQUEST_ID.test(dto.clientRequestId)) {
      throw new BadRequestException('validation.invalid_request_id');
    }
  }
  if (dto.notes !== undefined && dto.notes !== null && typeof dto.notes !== 'string') {
    throw new BadRequestException('validation.invalid_value');
  }
}

/** The signed-in user. `department` comes from the user record (set by the JWT strategy). */
export type HandoverActor = Actor & { department?: Types.ObjectId | string | null };

@Injectable()
export class HandoversService {
  constructor(
    @InjectModel(Handover.name) private handoverModel: Model<HandoverDocument>,
    private activityLog: ActivityLogService,
    private eventEmitter: EventEmitter2,
    private access: ProjectAccessService,
    @Inject(forwardRef(() => ProjectsService))
    private projectsService: ProjectsService,
  ) {}

  /**
   * Handovers the actor may see. Roles with projects:read_all see all; everyone else
   * only the handovers of projects they are assigned to. (This used to return every
   * project's handovers to any logged-in user.)
   */
  async findAll(actor: HandoverActor, projectId?: string) {
    if (projectId !== undefined && !Types.ObjectId.isValid(projectId)) {
      throw new NotFoundException('project.not_found');
    }
    const visible = await this.access.visibleProjectIds(actor); // null = every project
    let match: Record<string, unknown> = {};
    if (visible) {
      // Own projects, plus (for leads) any handover to or from their own department.
      const reach: Record<string, unknown>[] = [{ project: { $in: visible } }];
      const dept = this.leadDepartment(actor);
      if (dept) reach.push({ fromDepartment: dept }, { toDepartment: dept });
      match = reach.length === 1 ? reach[0] : { $or: reach };
    }
    if (projectId) {
      const byProject = { project: new Types.ObjectId(projectId) };
      match = visible ? { $and: [match, byProject] } : byProject;
    }

    return this.handoverModel.aggregate([
      { $match: match },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: 'projects',
          let: { pid: '$project' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$pid'] } } },
            { $project: { _id: 1, title: 1 } },
          ],
          as: 'projectArr',
        },
      },
      {
        $lookup: {
          from: 'departments',
          let: { fid: '$fromDepartment' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$fid'] } } },
            { $project: { _id: 1, name: 1 } },
          ],
          as: 'fromDepartmentArr',
        },
      },
      {
        $lookup: {
          from: 'departments',
          let: { tid: '$toDepartment' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$tid'] } } },
            { $project: { _id: 1, name: 1 } },
          ],
          as: 'toDepartmentArr',
        },
      },
      {
        $lookup: {
          from: 'users',
          let: { uid: '$raisedBy' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$uid'] } } },
            {
              $lookup: {
                from: 'roles',
                let: { roleId: '$role' },
                pipeline: [
                  { $match: { $expr: { $eq: ['$_id', '$$roleId'] } } },
                  { $project: { name: 1 } },
                ],
                as: 'roleArr',
              },
            },
            { $addFields: { roleName: { $arrayElemAt: ['$roleArr.name', 0] } } },
            { $project: { _id: 1, name: 1, email: 1, roleName: 1 } },
          ],
          as: 'raisedByArr',
        },
      },
      {
        $lookup: {
          from: 'tidocuments',
          let: { pfids: '$proofFiles' },
          pipeline: [
            { $match: { $expr: { $in: ['$_id', { $ifNull: ['$$pfids', []] }] } } },
            { $project: { _id: 1, fileName: 1, driveLink: 1, mimeType: 1, type: 1 } },
          ],
          as: 'proofFilesArr',
        },
      },
      {
        $addFields: {
          project: { $arrayElemAt: ['$projectArr', 0] },
          fromDepartment: { $arrayElemAt: ['$fromDepartmentArr', 0] },
          toDepartment: { $arrayElemAt: ['$toDepartmentArr', 0] },
          raisedBy: { $arrayElemAt: ['$raisedByArr', 0] },
          proofFiles: '$proofFilesArr',
        },
      },
      {
        $match: {
          $nor: [{
            status: 'draft',
            proofFiles: { $size: 0 },
            'raisedBy.roleName': { $in: ['MD', 'GM'] },
          }],
        },
      },
      { $unset: ['projectArr', 'fromDepartmentArr', 'toDepartmentArr', 'raisedByArr', 'proofFilesArr'] },
    ]);
  }

  async raise(
    dto: {
      projectId: string;
      fromDepartmentId: string;
      toDepartmentId: string;
      proofFileIds: string[];
      notes?: string;
      clientRequestId?: string;
    },
    actor: HandoverActor,
  ) {
    if (isHrRole(actor.roleName)) throw new ForbiddenException('auth.insufficient_permissions');
    if (!actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_RAISE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    assertValidRaiseInput(dto);
    await this.access.assertAccess(dto.projectId, actor);

    if (dto.clientRequestId) {
      const existing = await this.handoverModel.findOne({
        clientRequestId: dto.clientRequestId,
        raisedBy: new Types.ObjectId(actor._id),
      });
      if (existing) return existing;
    }

    if (!dto.proofFileIds || dto.proofFileIds.length === 0) {
      throw new BadRequestException('handover.proof_required');
    }

    await this.projectsService.assertHandoverTaskCompletion(dto.projectId, actor);

    let handover: HandoverDocument;
    try {
      handover = await this.handoverModel.create({
        project: new Types.ObjectId(dto.projectId),
        fromDepartment: new Types.ObjectId(dto.fromDepartmentId),
        toDepartment: new Types.ObjectId(dto.toDepartmentId),
        raisedBy: new Types.ObjectId(actor._id),
        proofFiles: dto.proofFileIds.map((id) => new Types.ObjectId(id)),
        clientRequestId: dto.clientRequestId,
        notes: dto.notes,
        status: 'draft',
        stageAdvanceRequest: actor.roleName === 'Employee' || actor.roleName === 'Department Head',
        createdBy: new Types.ObjectId(actor._id),
      });
    } catch (error) {
      if (dto.clientRequestId && isDuplicateKeyError(error)) {
        const existing = await this.handoverModel.findOne({
          clientRequestId: dto.clientRequestId,
          raisedBy: new Types.ObjectId(actor._id),
        });
        if (existing) return existing;
      }
      throw error;
    }

    await this.activityLog.record({
      actor: actor._id,
      action: 'handover.raised',
      entity: 'handovers',
      entityId: String(handover._id),
    });

    this.eventEmitter.emit('handover.raised', {
      projectId: dto.projectId,
      handoverId: String(handover._id),
      raisedById: actor._id,
    });

    return handover;
  }

  async recordDirectStageAdvance(dto: {
    projectId: string;
    fromDepartmentId: string;
    toDepartmentId: string;
    actorId: string;
  }) {
    const actorId = new Types.ObjectId(dto.actorId);
    return this.handoverModel.create({
      project: new Types.ObjectId(dto.projectId),
      fromDepartment: new Types.ObjectId(dto.fromDepartmentId),
      toDepartment: new Types.ObjectId(dto.toDepartmentId),
      raisedBy: actorId,
      confirmedBy: actorId,
      acceptedBy: actorId,
      status: 'accepted',
      directStageAdvance: true,
      createdBy: actorId,
    });
  }

  async createStageAdvanceRequest(dto: {
    projectId: string;
    fromDepartmentId: string;
    toDepartmentId: string;
    actor: HandoverActor;
  }) {
    if (
      !dto.actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_RAISE) ||
      dto.actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL)
    ) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const projectId = new Types.ObjectId(dto.projectId);
    const pending = await this.handoverModel.findOne({
      project: projectId,
      stageAdvanceRequest: true,
      status: { $in: ['draft', 'confirmed'] },
    });
    if (pending) throw new BadRequestException('handover.stage_advance_pending');

    const actorId = new Types.ObjectId(dto.actor._id);
    const handover = await this.handoverModel.create({
      project: projectId,
      fromDepartment: new Types.ObjectId(dto.fromDepartmentId),
      toDepartment: new Types.ObjectId(dto.toDepartmentId),
      raisedBy: actorId,
      stageAdvanceRequest: true,
      status: 'draft',
      createdBy: actorId,
    });

    await this.activityLog.record({
      actor: dto.actor._id,
      action: 'handover.stage_advance_requested',
      entity: 'handovers',
      entityId: String(handover._id),
    });
    this.eventEmitter.emit('handover.raised', {
      projectId: dto.projectId,
      handoverId: String(handover._id),
      raisedById: dto.actor._id,
    });

    return handover;
  }

  async assertProjectAccess(projectId: string, actor: HandoverActor) {
    await this.access.assertAccess(projectId, actor);
  }

  async findByClientRequestId(projectId: string, clientRequestId: string) {
    return this.handoverModel.findOne({
      project: new Types.ObjectId(projectId),
      clientRequestId,
    }).lean();
  }

  async raiseFromMobile(
    dto: {
      projectId: string;
      fromDepartmentId: string;
      toDepartmentId: string;
      proofFileIds: string[];
      clientRequestId?: string;
      notes?: string;
    },
    actor: HandoverActor,
  ) {
    if (isHrRole(actor.roleName)) throw new ForbiddenException('auth.insufficient_permissions');
    if (!actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_RAISE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    await this.access.assertAccess(dto.projectId, actor);
    if (!dto.proofFileIds.length) throw new BadRequestException('handover.proof_required');

    if (dto.clientRequestId) {
      const existing = await this.findByClientRequestId(dto.projectId, dto.clientRequestId);
      if (existing) {
        return { handover: existing, autoApproved: existing.status === 'accepted' };
      }
    }

    await this.projectsService.assertHandoverTaskCompletion(dto.projectId, actor);

    const autoApproved =
      actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_CONFIRM_FROM) &&
      actor.rolePermissions.includes(PERMISSIONS.PROJECTS_ADVANCE_STAGE);
    const actorId = new Types.ObjectId(actor._id);
    const handover = await this.handoverModel.create({
      project: new Types.ObjectId(dto.projectId),
      fromDepartment: new Types.ObjectId(dto.fromDepartmentId),
      toDepartment: new Types.ObjectId(dto.toDepartmentId),
      raisedBy: actorId,
      confirmedBy: autoApproved ? actorId : undefined,
      acceptedBy: autoApproved ? actorId : undefined,
      proofFiles: dto.proofFileIds.map((id) => new Types.ObjectId(id)),
      clientRequestId: dto.clientRequestId,
      notes: dto.notes,
      status: autoApproved ? 'accepted' : 'draft',
      stageAdvanceRequest: actor.roleName === 'Employee' || actor.roleName === 'Department Head',
      createdBy: actorId,
    });

    await this.activityLog.record({
      actor: actor._id,
      action: 'handover.raised',
      entity: 'handovers',
      entityId: String(handover._id),
    });

    if (autoApproved) {
      this.eventEmitter.emit('handover.status_changed', {
        projectId: dto.projectId,
        handoverId: String(handover._id),
        status: 'accepted',
        raisedById: actor._id,
        suppressNotification: true,
      });
    } else {
      this.eventEmitter.emit('handover.raised', {
        projectId: dto.projectId,
        handoverId: String(handover._id),
        raisedById: actor._id,
      });
    }

    return { handover, autoApproved };
  }

  async approveFromMobile(projectId: string, handoverId: string, actor: HandoverActor) {
    if (
      !actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_CONFIRM_FROM) ||
      !actor.rolePermissions.includes(PERMISSIONS.PROJECTS_ADVANCE_STAGE)
    ) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    await this.access.assertAccess(projectId, actor);

    const handover = await this.handoverModel.findById(handoverId);
    if (!handover) throw new NotFoundException('handover.not_found');
    if (String(handover.project) !== projectId) throw new NotFoundException('handover.not_found');
    if (handover.status !== 'draft') throw new BadRequestException('handover.invalid_transition');

    handover.status = 'accepted';
    handover.confirmedBy = new Types.ObjectId(actor._id);
    handover.acceptedBy = new Types.ObjectId(actor._id);
    await handover.save();
    await this.activityLog.record({
      actor: actor._id,
      action: 'handover.accepted',
      entity: 'handovers',
      entityId: handoverId,
    });
    this.eventEmitter.emit('handover.status_changed', {
      projectId,
      handoverId,
      status: 'accepted',
      raisedById: String(handover.raisedBy),
    });

    return {
      fromDepartment: handover.fromDepartment,
      toDepartment: handover.toDepartment,
    };
  }

  async confirm(id: string, actor: HandoverActor) {
    if (!actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_CONFIRM_FROM)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const handover = await this.handoverModel.findById(id);
    if (!handover) throw new NotFoundException('handover.not_found');
    await this.assertHandoverAccess(handover, actor, 'from');
    if (handover.status !== 'draft') {
      throw new BadRequestException('handover.invalid_transition');
    }

    if (handover.stageAdvanceRequest) {
      await this.projectsService.advanceStageFromHandover(
        String(handover.project),
        String(handover.fromDepartment),
        String(handover.toDepartment),
        actor,
      );
      handover.status = 'accepted';
      handover.confirmedBy = new Types.ObjectId(actor._id);
      handover.acceptedBy = new Types.ObjectId(actor._id);
      await handover.save();

      await this.activityLog.record({
        actor: actor._id,
        action: 'handover.stage_advance_approved',
        entity: 'handovers',
        entityId: id,
      });
      this.eventEmitter.emit('handover.status_changed', {
        projectId: String(handover.project),
        handoverId: id,
        status: 'accepted',
        raisedById: String(handover.raisedBy),
        toDepartmentId: String(handover.toDepartment),
      });
      return handover;
    }

    handover.status = 'confirmed';
    handover.confirmedBy = new Types.ObjectId(actor._id);
    await handover.save();

    await this.activityLog.record({
      actor: actor._id,
      action: 'handover.confirmed',
      entity: 'handovers',
      entityId: id,
    });

    this.eventEmitter.emit('handover.status_changed', {
      projectId: String(handover.project),
      handoverId: id,
      status: 'confirmed',
      raisedById: String(handover.raisedBy),
      toDepartmentId: String(handover.toDepartment),
    });

    return handover;
  }

  async accept(id: string, actor: HandoverActor) {
    if (!actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_ACCEPT_TO)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const handover = await this.handoverModel.findById(id);
    if (!handover) throw new NotFoundException('handover.not_found');
    await this.assertHandoverAccess(handover, actor, 'to');
    if (handover.status !== 'confirmed') {
      throw new BadRequestException('handover.invalid_transition');
    }

    handover.status = 'accepted';
    handover.acceptedBy = new Types.ObjectId(actor._id);
    await handover.save();

    await this.activityLog.record({
      actor: actor._id,
      action: 'handover.accepted',
      entity: 'handovers',
      entityId: id,
    });

    this.eventEmitter.emit('handover.status_changed', {
      projectId: String(handover.project),
      handoverId: id,
      status: 'accepted',
      raisedById: String(handover.raisedBy),
      toDepartmentId: String(handover.toDepartment),
    });

    return handover;
  }

  async reject(id: string, reason: string, actor: HandoverActor) {
    if (!actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_ACCEPT_TO)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    if (!reason?.trim()) throw new BadRequestException('handover.reason_required');

    const handover = await this.handoverModel.findById(id);
    if (!handover) throw new NotFoundException('handover.not_found');
    await this.assertHandoverAccess(handover, actor, 'to');
    if (handover.status !== 'confirmed') {
      throw new BadRequestException('handover.invalid_transition');
    }

    handover.status = 'rejected';
    handover.rejectionReason = reason;
    await handover.save();

    await this.activityLog.record({
      actor: actor._id,
      action: 'handover.rejected',
      entity: 'handovers',
      entityId: id,
      metadata: { reason },
    });

    this.eventEmitter.emit('handover.status_changed', {
      projectId: String(handover.project),
      handoverId: id,
      status: 'rejected',
      raisedById: String(handover.raisedBy),
      toDepartmentId: String(handover.toDepartment),
    });

    return handover;
  }

  /**
   * Department of an actor who leads a team (can confirm or accept handovers), or null.
   * The SOW flow is lead to lead: the sending lead confirms, the receiving lead accepts.
   * Project assignment is managed by hand, so those leads must still reach handovers of
   * their own department even when they are not named on the project. Plain employees
   * never get this: they only reach their assigned projects.
   */
  private leadDepartment(actor: HandoverActor): Types.ObjectId | null {
    const isLead =
      actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_CONFIRM_FROM) ||
      actor.rolePermissions.includes(PERMISSIONS.HANDOVERS_ACCEPT_TO);
    const dept = actor.department ? String(actor.department) : '';
    return isLead && Types.ObjectId.isValid(dept) ? new Types.ObjectId(dept) : null;
  }

  /**
   * May the actor act on this handover? Yes for a lead of the sending department
   * ('from': confirm) or the receiving department ('to': accept or reject); otherwise
   * only if they can see the handover's project (404 if not).
   */
  private async assertHandoverAccess(
    handover: { project: unknown; fromDepartment: unknown; toDepartment: unknown },
    actor: HandoverActor,
    side: 'from' | 'to',
  ) {
    const dept = this.leadDepartment(actor);
    const target = side === 'from' ? handover.fromDepartment : handover.toDepartment;
    if (dept && target && String(target) === String(dept)) return;
    await this.access.assertAccess(String(handover.project), actor);
  }

  async createDraft(dto: {
    projectId: string;
    fromDepartmentId: string;
    toDepartmentId: string;
    raisedById: string;
  }): Promise<void> {
    await this.handoverModel.create({
      project: new Types.ObjectId(dto.projectId),
      fromDepartment: new Types.ObjectId(dto.fromDepartmentId),
      toDepartment: new Types.ObjectId(dto.toDepartmentId),
      raisedBy: new Types.ObjectId(dto.raisedById),
      status: 'draft',
      createdBy: new Types.ObjectId(dto.raisedById),
    });
  }
}
