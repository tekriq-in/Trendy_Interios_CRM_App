import { Injectable, Logger, NotFoundException, ForbiddenException, BadRequestException, ConflictException, Inject } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Approval, ApprovalDocument } from './schemas/approval.schema';
import { ActivityLogService } from '../activity-log/activity-log.service';
import { PERMISSIONS } from '@ti/shared';
import { WHATSAPP_SERVICE, IWhatsAppService } from '../whatsapp/whatsapp.interface';
import { MessageGeneratorService, GenerateMessageDto, GenerateMessageResult } from '../message-generator/message-generator.service';
import { Project, ProjectDocument } from '../projects/schemas/project.schema';
import { ProjectAccessService } from '../../common/access/project-access.service';

const SIDE_EFFECTS = ['activity_log', 'client_message', 'project_status', 'stage_advance'] as const;
type SideEffect = (typeof SIDE_EFFECTS)[number];

// Kinds that message the client once approved, with their WhatsApp template
const TEMPLATE_MAP: Record<string, string> = {
  client_update: 'project_update',
  quotation: 'quotation_ready',
  order_confirmation: 'order_confirmed',
  drawing: 'drawing_ready',
  customer_sign_off: 'customer_sign_off',
};

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    @InjectModel(Approval.name) private approvalModel: Model<ApprovalDocument>,
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    private activityLog: ActivityLogService,
    @Inject(WHATSAPP_SERVICE) private whatsapp: IWhatsAppService,
    private messageGenerator: MessageGeneratorService,
    private eventEmitter: EventEmitter2,
    private access: ProjectAccessService,
  ) {}

  findAll() {
    return this.approvalModel.aggregate([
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
          from: 'users',
          let: { uid: '$requestedBy' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$uid'] } } },
            { $project: { _id: 1, name: 1, email: 1 } },
          ],
          as: 'requestedByArr',
        },
      },
      {
        $lookup: {
          from: 'users',
          let: { aid: '$approver' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$aid'] } } },
            { $project: { _id: 1, name: 1 } },
          ],
          as: 'approverArr',
        },
      },
      {
        $lookup: {
          from: 'tidocuments',
          let: { did: '$linkedDocument' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$did'] } } },
            { $project: { _id: 1, fileName: 1, driveLink: 1, mimeType: 1, type: 1 } },
          ],
          as: 'linkedDocumentArr',
        },
      },
      {
        $addFields: {
          project: { $arrayElemAt: ['$projectArr', 0] },
          requestedBy: { $arrayElemAt: ['$requestedByArr', 0] },
          approver: { $arrayElemAt: ['$approverArr', 0] },
          linkedDocument: { $arrayElemAt: ['$linkedDocumentArr', 0] },
        },
      },
      { $unset: ['projectArr', 'requestedByArr', 'approverArr', 'linkedDocumentArr'] },
    ]);
  }

  findMine(userId: string) {
    return this.approvalModel
      .find({ requestedBy: new Types.ObjectId(userId) })
      .populate('project', 'title')
      .populate('approver', 'name')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
  }

  findPending() {
    return this.approvalModel
      .find({ status: 'pending' })
      .populate('project', 'title')
      .populate('requestedBy', 'name email')
      .sort({ createdAt: 1 })
      .lean();
  }

  async generateMessage(dto: GenerateMessageDto): Promise<GenerateMessageResult> {
    return this.messageGenerator.generate(dto);
  }

  async request(
    dto: {
      projectId: string;
      kind: string;
      rawNotes?: string;
      generatedMessage?: string;
      linkedDocumentId?: string;
    },
    actor: { _id: string; rolePermissions: string[] },
  ) {
    if (!actor.rolePermissions.includes(PERMISSIONS.APPROVALS_REQUEST)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    // An Employee could raise a client-facing approval for ANY project, including
    // ones they are not assigned to, putting words in front of an MD/GM about a
    // client they have no business with.
    await this.access.assertAccess(dto.projectId, actor);

    if (dto.kind === 'client_update' && !dto.generatedMessage?.trim()) {
      throw new BadRequestException('approval.client_update_requires_generated_message');
    }

    const approval = await this.approvalModel.create({
      project: new Types.ObjectId(dto.projectId),
      kind: dto.kind,
      rawNotes: dto.rawNotes?.trim(),
      generatedMessage: dto.generatedMessage?.trim(),
      requestedBy: new Types.ObjectId(actor._id),
      linkedDocument: dto.linkedDocumentId ? new Types.ObjectId(dto.linkedDocumentId) : undefined,
      createdBy: new Types.ObjectId(actor._id),
    });

    await this.activityLog.record({
      actor: actor._id,
      action: 'approval.requested',
      entity: 'approvals',
      entityId: String(approval._id),
      metadata: { kind: dto.kind },
    });

    this.eventEmitter.emit('approval.requested', {
      approvalId: String(approval._id),
      projectId: dto.projectId,
      kind: dto.kind,
      requestedBy: actor._id,
    });

    return approval;
  }

  /**
   * Applies a decision only while the approval is still pending. The status is part
   * of the update filter so two concurrent decisions cannot both win (and send twice).
   */
  private async decide(id: string, update: Record<string, unknown>) {
    const approval = await this.approvalModel.findOneAndUpdate(
      { _id: id, status: 'pending' },
      update,
      { new: true },
    );
    if (approval) return approval;
    if (await this.approvalModel.exists({ _id: id })) {
      throw new ConflictException('approval.already_decided');
    }
    throw new NotFoundException('approval.not_found');
  }

  async approve(id: string, dto: { finalMessage?: string }, actor: { _id: string; rolePermissions: string[] }) {
    if (!actor.rolePermissions.includes(PERMISSIONS.APPROVALS_DECIDE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const approval = await this.decide(id, {
      status: 'approved',
      approver: new Types.ObjectId(actor._id),
      approvedAt: new Date(),
      pendingSideEffects: [...SIDE_EFFECTS],
      ...(dto.finalMessage ? { generatedMessage: dto.finalMessage.trim() } : {}),
    });

    return this.runSideEffects(approval, [...SIDE_EFFECTS], actor._id);
  }

  /** Runs whatever an earlier approve() could not finish. Safe to call repeatedly. */
  async complete(id: string, actor: { _id: string; rolePermissions: string[] }) {
    if (!actor.rolePermissions.includes(PERMISSIONS.APPROVALS_DECIDE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const approval = await this.approvalModel.findById(id);
    if (!approval) throw new NotFoundException('approval.not_found');
    if (approval.status !== 'approved') throw new ConflictException('approval.not_approved');

    const pending = SIDE_EFFECTS.filter((step) => approval.pendingSideEffects?.includes(step));
    return this.runSideEffects(approval, pending, actor._id);
  }

  /** Each step runs on its own: one failing does not stop the others. */
  private async runSideEffects(approval: ApprovalDocument, steps: SideEffect[], actorId: string) {
    const id = String(approval._id);
    const projectId = approval.project ? String(approval.project) : undefined;
    const run: Record<SideEffect, () => Promise<unknown>> = {
      activity_log: () =>
        this.activityLog.record({
          actor: String(approval.approver ?? actorId),
          action: 'approval.approved',
          entity: 'approvals',
          entityId: id,
          metadata: { kind: approval.kind },
        }),
      client_message: () => this.sendClientMessage(approval),
      // If the project was waiting for client approval, reset it back to active
      project_status: async () => {
        if (!projectId) return;
        await this.projectModel.updateOne(
          { _id: projectId, status: 'waiting_for_client_approval' },
          { $set: { status: 'active' } },
        );
      },
      stage_advance: async () => {
        if (approval.kind !== 'stage_advance' || !approval.metadata?.['nextStageId']) return;
        await this.eventEmitter.emitAsync('stage_advance.approved', {
          projectId,
          nextStageId: String(approval.metadata['nextStageId']),
          approvedBy: String(approval.approver ?? actorId),
          approvedAt: approval.approvedAt,
        });
      },
    };

    const failed: SideEffect[] = [];
    for (const step of steps) {
      try {
        await run[step]();
        await this.approvalModel.updateOne({ _id: id }, { $pull: { pendingSideEffects: step } });
      } catch (err) {
        failed.push(step);
        this.logger.error(`Approval ${id}: ${step} failed: ${(err as Error).message}`);
      }
    }

    approval.pendingSideEffects = failed;
    if (failed.length) {
      await this.activityLog
        .record({
          actor: actorId,
          action: 'approval.side_effect_failed',
          entity: 'approvals',
          entityId: id,
          metadata: { failed },
        })
        .catch((err: Error) => this.logger.error(`Approval ${id}: could not log failure: ${err.message}`));
    }
    return approval;
  }

  /**
   * Sends the client message at most once. `whatsappScheduled` is claimed before
   * sending and released only when the provider says nothing was sent. If the send
   * throws, delivery is unknown, so the claim is kept and it is never sent again.
   */
  private async sendClientMessage(approval: ApprovalDocument) {
    const templateName = TEMPLATE_MAP[approval.kind];
    if (!templateName) return;

    const id = String(approval._id);
    if (approval.whatsappScheduled) {
      if (approval.whatsappMessageId) return;
      throw new Error('delivery unknown, check WhatsApp before contacting the client again');
    }

    await approval.populate({
      path: 'project',
      populate: { path: 'client', select: 'phone name whatsappOptIn' },
    });
    const project = approval.project as unknown as {
      title: string;
      client: { phone: string; name: string; whatsappOptIn: boolean };
    };
    if (!project?.client?.phone || project.client.whatsappOptIn === false) return;

    const { name: clientName, phone } = project.client;
    let params: string[];
    if (approval.kind === 'client_update' || approval.kind === 'quotation') {
      params = [clientName, project.title, approval.generatedMessage?.trim() ?? ''];
    } else if (approval.kind === 'drawing' || approval.kind === 'customer_sign_off') {
      params = [clientName, project.title, ''];
    } else {
      params = [clientName, project.title];
    }

    const claim = await this.approvalModel.updateOne(
      { _id: id, status: 'approved', whatsappScheduled: { $ne: true } },
      { $set: { whatsappScheduled: true } },
    );
    if (!claim.modifiedCount) throw new Error('message is already being sent');
    approval.whatsappScheduled = true;

    const wamid = await this.whatsapp.sendTemplate(phone, templateName, params, approval.language ?? 'en');
    if (!wamid) {
      approval.whatsappScheduled = false;
      await this.approvalModel.updateOne({ _id: id }, { $set: { whatsappScheduled: false } });
      throw new Error('WhatsApp did not accept the message');
    }

    approval.whatsappMessageId = wamid;
    approval.whatsappDeliveryStatus = 'sent';
    await this.approvalModel.updateOne(
      { _id: id },
      { $set: { whatsappMessageId: wamid, whatsappDeliveryStatus: 'sent' } },
    );
  }

  @OnEvent('stage_advance.requested')
  async onStageAdvanceRequested(payload: { projectId: string; nextStageId: string; requestedBy: string }) {
    const existing = await this.approvalModel.findOne({
      project: new Types.ObjectId(payload.projectId),
      kind: 'stage_advance',
      status: 'pending',
      'metadata.nextStageId': payload.nextStageId,
    });
    if (existing) return; // avoid duplicates

    const approval = await this.approvalModel.create({
      project: new Types.ObjectId(payload.projectId),
      kind: 'stage_advance',
      requestedBy: new Types.ObjectId(payload.requestedBy),
      createdBy: new Types.ObjectId(payload.requestedBy),
      metadata: { nextStageId: payload.nextStageId },
      rawNotes: 'Employee requested stage advance — awaiting dept head approval.',
    });

    await this.activityLog.record({
      actor: payload.requestedBy,
      action: 'approval.requested',
      entity: 'approvals',
      entityId: String(approval._id),
      metadata: { kind: 'stage_advance', nextStageId: payload.nextStageId },
    });

    this.eventEmitter.emit('approval.requested', {
      approvalId: String(approval._id),
      projectId: payload.projectId,
      kind: 'stage_advance',
      requestedBy: payload.requestedBy,
    });
  }

  async reject(id: string, reason: string, actor: { _id: string; rolePermissions: string[] }) {
    if (!actor.rolePermissions.includes(PERMISSIONS.APPROVALS_DECIDE)) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }

    const approval = await this.decide(id, {
      status: 'rejected',
      approver: new Types.ObjectId(actor._id),
      rejectionReason: reason,
    });

    await this.activityLog.record({
      actor: actor._id,
      action: 'approval.rejected',
      entity: 'approvals',
      entityId: id,
      metadata: { reason },
    });

    return approval;
  }
}
