import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';
import { basePlugin } from '../../../common/schemas/base.plugin';

export type ApprovalDocument = Approval & Document;

@Schema({ timestamps: true })
export class Approval {
  @Prop({ type: Types.ObjectId, ref: 'Project', required: true })
  project: Types.ObjectId;

  @Prop({
    type: String,
    enum: [
      'quotation',
      'order_confirmation',
      'client_update',
      'drawing',
      'customer_sign_off',
      'shade_card',
      'shade_card_customer',
      'stage_advance',
    ],
    required: true,
  })
  kind: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  requestedBy: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  approver: Types.ObjectId;

  @Prop({
    type: String,
    enum: ['pending', 'approved', 'rejected'],
    default: 'pending',
  })
  status: string;

  @Prop({ trim: true })
  rejectionReason: string;

  @Prop({ type: Types.ObjectId, ref: 'TIDocument' })
  linkedDocument: Types.ObjectId;

  @Prop({ trim: true })
  rawNotes: string;

  @Prop({ trim: true })
  generatedMessage: string;

  @Prop()
  approvedAt: Date;

  @Prop({ default: false })
  whatsappScheduled: boolean;

  // Side effects of an approval that have not completed yet. Written together with
  // the decision, so a failure (or a crash) stays visible and can be completed later.
  @Prop({ type: [String], default: [] })
  pendingSideEffects: string[];

  // Phase A — template language and delivery tracking
  @Prop({ type: String, enum: ['en', 'ta'], default: 'en' })
  language: string;

  @Prop({ trim: true })
  whatsappMessageId: string;

  @Prop({ type: String, enum: ['sent', 'delivered', 'read', 'failed'] })
  whatsappDeliveryStatus: string;

  // Generic metadata (e.g. nextStageId for stage_advance kind)
  @Prop({ type: Object })
  metadata: Record<string, unknown>;

  // Phase B — customer confirmation
  @Prop({ default: false })
  customerConfirmed: boolean;

  @Prop()
  customerConfirmedAt: Date;

  @Prop({ trim: true })
  customerReplyText: string;
}

export const ApprovalSchema = SchemaFactory.createForClass(Approval);
ApprovalSchema.plugin(basePlugin);
ApprovalSchema.index({ project: 1 });
ApprovalSchema.index({ status: 1 });
ApprovalSchema.index({ kind: 1 });
