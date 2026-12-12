import { BadRequestException, Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Model, Types } from 'mongoose';
import { ShadeCardEntry, ShadeCardEntryDocument } from './schemas/shade-card.schema';
import { CreateShadeCardEntryDto, UpdateShadeCardEntryDto } from './dto/shade-card.dto';
import { ShadeCardPdfService } from './shade-card-pdf.service';
import { DRIVE_SERVICE, IDriveService } from '../drive/drive.interface';
import { WHATSAPP_SERVICE, IWhatsAppService } from '../whatsapp/whatsapp.interface';
import { Project, ProjectDocument } from '../projects/schemas/project.schema';
import { Approval, ApprovalDocument } from '../approvals/schemas/approval.schema';
import { ProjectAccessService, type Actor } from '../../common/access/project-access.service';
<<<<<<< HEAD
import { ActivityLogService } from '../activity-log/activity-log.service';

type ApprovalLean = {
  _id: Types.ObjectId;
  status: string;
  rejectionReason?: string;
  createdAt?: Date;
  customerConfirmed?: boolean;
};

const SHADE_CARD_MD_KIND = 'shade_card';
const SHADE_CARD_CUSTOMER_KIND = 'shade_card_customer';
=======

/**
 * Makes free text safe to use inside a file name. The project title was used
 * verbatim, so a title like "Kumar: 3BHK / Phase 2" (colon, slash) made the upload
 * fail with ENOENT and "../" could escape the target folder.
 */
export function safeFileSegment(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'Project'
  );
}
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc

@Injectable()
export class ShadeCardService implements OnModuleInit {
  private readonly logger = new Logger(ShadeCardService.name);

  constructor(
    @InjectModel(ShadeCardEntry.name) private model: Model<ShadeCardEntryDocument>,
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    @InjectModel(Approval.name) private approvalModel: Model<ApprovalDocument>,
    private pdfService: ShadeCardPdfService,
    @Inject(DRIVE_SERVICE) private drive: IDriveService,
    @Inject(WHATSAPP_SERVICE) private whatsapp: IWhatsAppService,
    private access: ProjectAccessService,
<<<<<<< HEAD
    private activityLog: ActivityLogService,
    private eventEmitter: EventEmitter2,
=======
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
  ) {}

  /**
   * One-time backfill for cards sent before revisions existed. Each earlier shade_card
   * approval counts as one send; an entry belongs to the first send made at/after its creation.
   */
  async onModuleInit() {
    try {
      const sends = (await this.approvalModel
        .find({
          $or: [
            { kind: SHADE_CARD_CUSTOMER_KIND },
            { kind: SHADE_CARD_MD_KIND, rawNotes: /WhatsApp/ },
          ],
        })
        .sort({ createdAt: 1 })
        .select('project createdAt')
        .lean()) as unknown as Array<{ project: Types.ObjectId; createdAt: Date }>;
      const byProject = new Map<string, Date[]>();
      for (const send of sends) {
        const key = String(send.project);
        byProject.set(key, [...(byProject.get(key) ?? []), new Date(send.createdAt)]);
      }

      for (const [projectId, dates] of byProject) {
        const project = await this.projectModel.findById(projectId).select('shadeCardRevision').lean();
        if (!project || (project.shadeCardRevision ?? 0) > 0) continue;

        const entries = (await this.model
          .find({ project: new Types.ObjectId(projectId), revision: { $exists: false } })
          .select('_id createdAt')
          .lean()) as unknown as Array<{ _id: Types.ObjectId; createdAt: Date }>;
        const ops = entries
          .map((e) => ({ id: e._id, rev: dates.findIndex((d) => d >= new Date(e.createdAt)) + 1 }))
          .filter((e) => e.rev > 0)
          .map((e) => ({ updateOne: { filter: { _id: e.id }, update: { $set: { revision: e.rev } } } }));
        if (ops.length) await this.model.bulkWrite(ops);
        await this.projectModel.updateOne({ _id: projectId }, { $set: { shadeCardRevision: dates.length } });
        this.logger.log(`Backfilled shade card revisions for project ${projectId} (R${dates.length})`);
      }
    } catch (err) {
      this.logger.error(`Shade card revision backfill failed: ${(err as Error).message}`);
    }
  }

<<<<<<< HEAD
  async findByProject(projectId: string, actor: Actor) {
    await this.access.assertAccess(projectId, actor);
=======
  /**
   * Every public method below checks the caller may see the project first. The
   * shade-card routes had no project check at all, so an Employee could read,
   * add, edit, delete, reorder and even SEND (to the client) another project's card.
   */
  async findByProject(projectId: string, actor: Actor) {
    await this.access.assertAccess(projectId, actor);
    return this.loadEntries(projectId);
  }

  /** Unchecked read, for use only after access has already been asserted. */
  private async loadEntries(projectId: string) {
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
    return this.model
      .find({ project: new Types.ObjectId(projectId) })
      .sort({ slNo: 1, createdAt: 1 })
      .lean();
  }

<<<<<<< HEAD
  async create(projectId: string, dto: CreateShadeCardEntryDto, actor: Actor) {
    await this.access.assertAccess(projectId, actor);
=======
  /** Resolves the project an entry belongs to and asserts access to it. */
  private async assertEntryAccess(entryId: string, actor: Actor): Promise<void> {
    if (!Types.ObjectId.isValid(entryId)) throw new NotFoundException('shade_card.not_found');
    const entry = await this.model.findById(entryId).select('project').lean();
    if (!entry) throw new NotFoundException('shade_card.not_found');
    await this.access.assertAccess(String(entry.project), actor);
  }

  async create(projectId: string, dto: CreateShadeCardEntryDto, actor: Actor) {
    await this.access.assertAccess(projectId, actor);
    const actorId = actor._id;
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
    // Auto-assign slNo as next available if not provided
    if (dto.slNo == null) {
      const count = await this.model.countDocuments({ project: new Types.ObjectId(projectId) });
      dto.slNo = count + 1;
    }
    const entry = new this.model({
      ...dto,
      project: new Types.ObjectId(projectId),
      createdBy: new Types.ObjectId(actor._id),
    });
    return entry.save();
  }

  async update(id: string, dto: UpdateShadeCardEntryDto, actor: Actor) {
<<<<<<< HEAD
    const existing = await this.model.findById(id).select('project').lean();
    if (!existing) throw new NotFoundException('shade_card.not_found');
    await this.access.assertAccess(String(existing.project), actor);
=======
    await this.assertEntryAccess(id, actor);
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
    const entry = await this.model.findByIdAndUpdate(
      id,
      { ...dto, updatedBy: new Types.ObjectId(actor._id) },
      { new: true },
    );
    if (!entry) throw new NotFoundException('shade_card.not_found');
    return entry;
  }

  async remove(id: string, actor: Actor) {
<<<<<<< HEAD
    const existing = await this.model.findById(id).select('project').lean();
    if (!existing) throw new NotFoundException('shade_card.not_found');
    await this.access.assertAccess(String(existing.project), actor);
=======
    await this.assertEntryAccess(id, actor);
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
    const entry = await this.model.findByIdAndDelete(id);
    if (!entry) throw new NotFoundException('shade_card.not_found');
    return { deleted: true };
  }

  async suggestions(q: string, field: 'codeName' | 'area' | 'units') {
    // Escape: a raw user string like "(a+)+" is a catastrophic-backtracking
    // pattern (same ReDoS class as VULN-001 in the clients search).
    const regex = new RegExp(q.slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    if (field === 'codeName') {
      // Return value + photoUrl so the UI can pre-fill the swatch photo
      const results = await this.model.aggregate([
        { $match: { codeName: regex } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$codeName', photoUrl: { $first: '$photoUrl' } } },
        { $sort: { _id: 1 } },
        { $limit: 10 },
      ]);
      return results.map((r: { _id: string; photoUrl?: string }) => ({
        value: r._id,
        photoUrl: r.photoUrl ?? null,
      }));
    }
    if (field === 'units') {
      const results = await this.model.aggregate([
        { $unwind: '$units' },
        { $match: { units: regex } },
        { $group: { _id: '$units' } },
        { $sort: { _id: 1 } },
        { $limit: 10 },
      ]);
      return results.map((r: { _id: string }) => ({ value: r._id, photoUrl: null }));
    }
    // area — simple distinct
    const values: string[] = await this.model.distinct(field, { [field]: regex });
    return values.slice(0, 10).map((v) => ({ value: v, photoUrl: null }));
  }

<<<<<<< HEAD
  async getWorkflow(projectId: string, actor: Actor) {
    await this.access.assertAccess(projectId, actor);
    const entries = await this.findByProject(projectId, actor);
    const md = await this.latestApproval(projectId, SHADE_CARD_MD_KIND);
    const customer = await this.latestApproval(projectId, SHADE_CARD_CUSTOMER_KIND);
    return {
      entryCount: entries.length,
      md: this.toSnapshot(md),
      customer: this.toSnapshot(customer),
      canSubmitMd: this.canSubmitMd(entries.length, md, customer),
      canSendToCustomer: this.canSendToCustomer(md, customer),
    };
  }

  /**
   * Designer submits material selection for MD review. Never contacts the customer.
   */
  async submitMdReview(projectId: string, actor: Actor) {
    await this.access.assertAccess(projectId, actor);
    const entries = await this.findByProject(projectId, actor);
=======
  async sendApproval(projectId: string, actor: Actor) {
    await this.access.assertAccess(projectId, actor);
    const actorId = actor._id;
    const entries = await this.loadEntries(projectId);
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
    if (entries.length === 0) {
      throw new BadRequestException('shade_card.no_entries');
    }

    const md = await this.latestApproval(projectId, SHADE_CARD_MD_KIND);
    const customer = await this.latestApproval(projectId, SHADE_CARD_CUSTOMER_KIND);
    if (!this.canSubmitMd(entries.length, md, customer)) {
      if (md?.status === 'pending') {
        throw new BadRequestException('shade_card.md_review_pending');
      }
      throw new BadRequestException('shade_card.md_submit_not_allowed');
    }

    const project = await this.projectModel.findById(projectId).select('title').lean();
    if (!project) throw new NotFoundException('project.not_found');

    const summary = entries
      .map((e) => `${e.area}: ${e.units.join(', ')} — ${e.material}: ${e.codeName}`)
      .join('; ');
    const approval = await this.approvalModel.create({
      project: new Types.ObjectId(projectId),
      kind: SHADE_CARD_MD_KIND,
      rawNotes: `Material selection for "${project.title}" submitted for MD review (${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}). Not sent to customer. ${summary}`,
      requestedBy: new Types.ObjectId(actor._id),
      createdBy: new Types.ObjectId(actor._id),
    });

    await this.activityLog.record({
      actor: actor._id,
      action: 'approval.requested',
      entity: 'approvals',
      entityId: String(approval._id),
      metadata: { kind: SHADE_CARD_MD_KIND, projectId },
    });

    this.eventEmitter.emit('approval.requested', {
      approvalId: String(approval._id),
      projectId,
      kind: SHADE_CARD_MD_KIND,
      requestedBy: actor._id,
    });

    return approval;
  }

  async sendApproval(projectId: string, actor: Actor) {
    await this.access.assertAccess(projectId, actor);
    const entries = await this.findByProject(projectId, actor);
    if (entries.length === 0) {
      throw new BadRequestException('shade_card.no_entries');
    }

    const md = await this.latestApproval(projectId, SHADE_CARD_MD_KIND);
    const customer = await this.latestApproval(projectId, SHADE_CARD_CUSTOMER_KIND);
    if (!this.canSendToCustomer(md, customer)) {
      if (md?.status === 'pending') {
        throw new BadRequestException('shade_card.md_review_pending');
      }
      if (md?.status === 'rejected') {
        throw new BadRequestException('shade_card.md_rejected');
      }
      if (customer?.status === 'pending') {
        throw new BadRequestException('shade_card.customer_pending');
      }
      throw new BadRequestException('shade_card.md_approval_required');
    }

    const project = await this.projectModel
      .findById(projectId)
      .populate<{ client: { name: string; phone?: string } }>('client', 'name phone')
      .lean();
    if (!project) throw new NotFoundException('project.not_found');

    const client = project.client as unknown as { name: string; phone?: string };

    // One card per project: every send is a new revision. Entries not sent before go out in it.
    const revision = (project.shadeCardRevision ?? 0) + 1;
    const newEntries = entries.filter((e) => e.revision == null).length;

    // Generate PDF
    const pdfBuffer = await this.pdfService.generate(
      { title: project.title, clientName: client?.name, revision },
      entries.map((e) => ({
        slNo: e.slNo,
        area: e.area,
        units: e.units,
        material: e.material,
        codeName: e.codeName,
        remarks: e.remarks,
        revision: e.revision ?? revision,
      })),
    );

    // Upload to drive to get a public URL
    const fileName = `Material_Approval_Sheet_${safeFileSegment(project.title)}_R${revision}_${Date.now()}.pdf`;
    const uploaded = await this.drive.uploadFile(pdfBuffer, fileName, 'application/pdf', 'shade-cards');

    // Send via WhatsApp if client has a phone number
    if (client?.phone) {
      const caption = `Dear ${client.name}, please find the Material Approval Sheet (Revision R${revision}) for your project "${project.title}". Kindly review and confirm your approval.`;
      await this.whatsapp.sendDocument(client.phone, uploaded.webViewLink, fileName, caption);
    }

    // Sent — stamp the revision on the new entries and on the project
    await this.model.updateMany(
      { project: new Types.ObjectId(projectId), revision: { $exists: false } },
      { $set: { revision } },
    );
    await this.projectModel.findByIdAndUpdate(projectId, {
      status: 'waiting_for_client_approval',
      shadeCardRevision: revision,
    });

    const approval = await this.approvalModel.create({
      project: new Types.ObjectId(projectId),
      kind: SHADE_CARD_CUSTOMER_KIND,
      rawNotes: `Material Approval Sheet R${revision} (${newEntries} new ${newEntries === 1 ? 'entry' : 'entries'}) sent to ${client?.name ?? 'customer'} via WhatsApp PDF after MD approval. Waiting for client confirmation.`,
      requestedBy: new Types.ObjectId(actor._id),
      createdBy: new Types.ObjectId(actor._id),
    });

    await this.activityLog.record({
      actor: actor._id,
      action: 'approval.requested',
      entity: 'approvals',
      entityId: String(approval._id),
      metadata: { kind: SHADE_CARD_CUSTOMER_KIND, projectId, revision },
    });

    this.eventEmitter.emit('approval.requested', {
      approvalId: String(approval._id),
      projectId,
      kind: SHADE_CARD_CUSTOMER_KIND,
      requestedBy: actor._id,
    });

    return { pdfUrl: uploaded.webViewLink, sentToPhone: client?.phone ?? null, revision, newEntries };
  }

<<<<<<< HEAD
  async assertCustomerApprovedForPurchase(projectId: string) {
    const customer = await this.latestApproval(projectId, SHADE_CARD_CUSTOMER_KIND);
    if (customer?.status === 'approved' || customer?.customerConfirmed) return;
    throw new BadRequestException('shade_card.customer_approval_required');
  }

  private async latestApproval(projectId: string, kind: string): Promise<ApprovalLean | null> {
    return this.approvalModel
      .findOne({ project: new Types.ObjectId(projectId), kind })
      .sort({ createdAt: -1 })
      .lean() as Promise<ApprovalLean | null>;
  }

  private toSnapshot(row: ApprovalLean | null) {
    if (!row) return null;
    return {
      _id: String(row._id),
      status: row.status,
      rejectionReason: row.rejectionReason ?? null,
      createdAt: row.createdAt ?? null,
      customerConfirmed: Boolean(row.customerConfirmed),
    };
  }

  private canSubmitMd(
    entryCount: number,
    md: ApprovalLean | null,
    customer: ApprovalLean | null,
  ) {
    if (entryCount === 0) return false;
    if (md?.status === 'pending') return false;
    if (customer?.status === 'pending') return false;
    if (md?.status === 'rejected') return true;
    if (md?.status === 'approved' && !customer) return false;
    return true;
  }

  private canSendToCustomer(md: ApprovalLean | null, customer: ApprovalLean | null) {
    if (md?.status !== 'approved') return false;
    if (customer?.status === 'pending') return false;
    if (!customer) return true;
    const mdAt = md.createdAt ? new Date(md.createdAt).getTime() : 0;
    const customerAt = customer.createdAt ? new Date(customer.createdAt).getTime() : 0;
    return customer.status === 'rejected' || mdAt > customerAt;
  }

  async reorder(projectId: string, orderedIds: string[], actor: Actor) {
    await this.access.assertAccess(projectId, actor);
    const project = new Types.ObjectId(projectId);
    await Promise.all(
      orderedIds.map((id, idx) =>
        this.model.updateOne(
          { _id: new Types.ObjectId(id), project },
          { $set: { slNo: idx + 1 } },
        ),
      ),
    );
    return this.findByProject(projectId, actor);
=======
  async reorder(projectId: string, orderedIds: string[], actor: Actor) {
    if (
      !Types.ObjectId.isValid(projectId) ||
      !Array.isArray(orderedIds) ||
      !orderedIds.every((id) => typeof id === 'string' && Types.ObjectId.isValid(id))
    ) {
      throw new BadRequestException('validation.invalid_id');
    }
    await this.access.assertAccess(projectId, actor);
    // Scope every update to this project. Previously the entry ids were updated
    // wherever they lived, so a caller could renumber another project's shade
    // card by passing its entry ids under their own project's URL.
    await Promise.all(
      orderedIds.map((id, idx) =>
        this.model.updateOne(
          { _id: id, project: new Types.ObjectId(projectId) },
          { slNo: idx + 1 },
        ),
      ),
    );
    return this.loadEntries(projectId);
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
  }
}
