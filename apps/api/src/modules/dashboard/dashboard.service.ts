import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Project, ProjectDocument } from '../projects/schemas/project.schema';
import { Blocker, BlockerDocument } from '../blockers/schemas/blocker.schema';
import { Approval, ApprovalDocument } from '../approvals/schemas/approval.schema';
import { Task, TaskDocument } from '../tasks/schemas/task.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { PurchaseItem, PurchaseItemDocument } from '../purchase-items/schemas/purchase-item.schema';
import { Handover, HandoverDocument } from '../handovers/schemas/handover.schema';
import { PERMISSIONS } from '@ti/shared';

type ActivityPeriod = { from?: string; to?: string };
type DashboardActor = {
  _id: string;
  rolePermissions: string[];
  roleName?: string;
  department?: Types.ObjectId | string | null;
};

@Injectable()
export class DashboardService {
  constructor(
    @InjectModel(Project.name) private projectModel: Model<ProjectDocument>,
    @InjectModel(Blocker.name) private blockerModel: Model<BlockerDocument>,
    @InjectModel(Approval.name) private approvalModel: Model<ApprovalDocument>,
    @InjectModel(Task.name) private taskModel: Model<TaskDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(PurchaseItem.name) private purchaseItemModel: Model<PurchaseItemDocument>,
    @InjectModel(Handover.name) private handoverModel: Model<HandoverDocument>,
  ) {}

  private getActivityRange(period: ActivityPeriod) {
    if (!period.from && !period.to) return null;

    const parseDate = (value: string | undefined, field: string) => {
      if (!value) return undefined;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new BadRequestException(`dashboard.invalid_${field}_date`);
      }
      const date = new Date(`${value}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new BadRequestException(`dashboard.invalid_${field}_date`);
      }
      return date;
    };

    const from = parseDate(period.from, 'from');
    const to = parseDate(period.to, 'to');
    if (from && to && from > to) {
      throw new BadRequestException('dashboard.invalid_date_range');
    }

    const range: Record<string, Date> = {};
    if (from) range.$gte = from;
    if (to) {
      const endExclusive = new Date(to);
      endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
      range.$lt = endExclusive;
    }
    return range;
  }

  private async getAssignedProjectIds(actor: DashboardActor): Promise<Types.ObjectId[] | null> {
    if (actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL)) return null;

    const projects = await this.projectModel
      .find({ assignedTeam: new Types.ObjectId(actor._id) })
      .select('_id')
      .lean();
    return projects.map((project) => new Types.ObjectId(String(project._id)));
  }

  private async getProjectsWithActivity(
    period: ActivityPeriod,
    projectScope: Types.ObjectId[] | null,
  ): Promise<string[] | null> {
    const dateRange = this.getActivityRange(period);
    if (!dateRange) return null;

    const dateMatch = (fields: string[]) => {
      const match = {
        $or: fields.map((field) => ({ [field]: dateRange })),
      };
      return projectScope ? { $and: [{ project: { $in: projectScope } }, match] } : match;
    };

    const projectDateMatch = {
      $or: [
        { createdAt: dateRange },
        { updatedAt: dateRange },
        { 'stageHistory.enteredAt': dateRange },
        { 'stageHistory.completedAt': dateRange },
      ],
    };
    const projectMatch = projectScope
      ? { $and: [{ _id: { $in: projectScope } }, projectDateMatch] }
      : projectDateMatch;

    const [projects, tasks, approvals, blockers, purchaseItems, handovers] = await Promise.all([
      this.projectModel
        .find(projectMatch)
        .select('_id')
        .lean(),
      this.taskModel.find(dateMatch(['createdAt', 'updatedAt', 'completedAt'])).select('project').lean(),
      this.approvalModel.find(dateMatch(['createdAt', 'updatedAt', 'approvedAt', 'customerConfirmedAt'])).select('project').lean(),
      this.blockerModel.find(dateMatch(['createdAt', 'updatedAt', 'slaTriggeredAt', 'resolvedAt'])).select('project').lean(),
      this.purchaseItemModel.find(dateMatch(['createdAt', 'updatedAt', 'orderedAt', 'receivedAt'])).select('project').lean(),
      this.handoverModel.find(dateMatch(['createdAt', 'updatedAt'])).select('project').lean(),
    ]);

    return [...new Set([
      ...projects.map((project) => String(project._id)),
      ...tasks.map((item) => String(item.project)),
      ...approvals.map((item) => String(item.project)),
      ...blockers.map((item) => String(item.project)),
      ...purchaseItems.map((item) => String(item.project)),
      ...handovers.map((item) => String(item.project)),
    ])];
  }

  private async getProjectIds(period: ActivityPeriod, actor: DashboardActor) {
    const projectScope = await this.getAssignedProjectIds(actor);
    const activityProjectIds = await this.getProjectsWithActivity(period, projectScope);
    return activityProjectIds ?? projectScope?.map(String) ?? null;
  }

  async getBoard(period: ActivityPeriod, actor: DashboardActor) {
    const projectIds = await this.getProjectIds(period, actor);
    const filter: Record<string, unknown> = { status: 'active' };
    if (projectIds) filter._id = { $in: projectIds };

    const projects = await this.projectModel
      .find(filter)
      .populate('client', 'name')
      .populate('currentStage', 'name order')
      .select('title client currentStage progressPct targetDate status createdAt updatedAt stageHistory')
      .lean();

    const grouped: Record<string, typeof projects> = {};
    for (const p of projects) {
      const stageName =
        (p.currentStage as unknown as { name: string } | null)?.name ?? 'Unassigned';
      if (!grouped[stageName]) grouped[stageName] = [];
      grouped[stageName].push(p);
    }

    return grouped;
  }

  async getWorkload(period: ActivityPeriod, actor: DashboardActor) {
    const projectIds = await this.getProjectIds(period, actor);
    const employeeFilter = actor && !actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL)
      ? { _id: new Types.ObjectId(actor._id), isActive: true }
      : { isActive: true };
    const [tasks, employees] = await Promise.all([
      this.taskModel
      .aggregate([
        {
          $match: {
            status: { $in: ['pending', 'in_progress'] },
            ...(projectIds
              ? { project: { $in: projectIds.map((projectId) => new Types.ObjectId(projectId)) } }
              : {}),
          },
        },
        {
          $group: {
            _id: '$assignedTo',
            totalTasks: { $sum: 1 },
            inProgress: { $sum: { $cond: [{ $eq: ['$status', 'in_progress'] }, 1, 0] } },
          },
        },
        {
          $lookup: {
            from: 'users',
            localField: '_id',
            foreignField: '_id',
            as: 'user',
          },
        },
        { $unwind: '$user' },
        {
          $project: {
            userId: '$_id',
            userName: '$user.name',
            totalTasks: 1,
            inProgress: 1,
          },
        },
        { $sort: { totalTasks: -1 } },
      ])
      .exec(),
      this.userModel.find(employeeFilter).select('_id name').lean(),
    ]);

    const workloadByUser = new Map(
      tasks.map((task: { userId: unknown; totalTasks: number; inProgress: number }) => [
        String(task.userId),
        task,
      ]),
    );

    return employees
      .map((employee) => {
        const workload = workloadByUser.get(String(employee._id));
        return {
          userId: String(employee._id),
          userName: employee.name,
          totalTasks: workload?.totalTasks ?? 0,
          inProgress: workload?.inProgress ?? 0,
        };
      })
      .sort((a, b) => b.totalTasks - a.totalTasks || a.userName.localeCompare(b.userName));
  }

  async getBlockersSummary(period: ActivityPeriod, actor: DashboardActor) {
    const filter: Record<string, unknown> = { status: { $in: ['open', 'sla_triggered'] } };
    if (
      !actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL) &&
      actor.roleName === 'Department Head' &&
      actor.department &&
      Types.ObjectId.isValid(String(actor.department))
    ) {
      const employees = await this.userModel
        .find({ department: new Types.ObjectId(String(actor.department)) })
        .select('_id')
        .lean();
      const employeeIds = employees.map((employee) => employee._id);
      if (employeeIds.length === 0) return [];
      filter.raisedBy = { $in: employeeIds };
      const dateRange = this.getActivityRange(period);
      if (dateRange) filter.createdAt = dateRange;
    } else {
      const projectIds = await this.getProjectIds(period, actor);
      if (projectIds) filter.project = { $in: projectIds };
    }

    return this.blockerModel
      .find(filter)
      .populate('project', 'title')
      .populate('raisedBy', 'name')
      .sort({ createdAt: -1 })
      .lean();
  }

  async getStageDurations(period: ActivityPeriod, actor: DashboardActor) {
    const dateRange = this.getActivityRange(period);
    const projectIds = await this.getProjectIds(period, actor);
    const results = await this.projectModel.aggregate([
      ...(projectIds
        ? [{ $match: { _id: { $in: projectIds.map((projectId) => new Types.ObjectId(projectId)) } } }]
        : []),
      { $unwind: '$stageHistory' },
      { $match: { 'stageHistory.completedAt': { $exists: true, $ne: null } } },
      ...(dateRange ? [{ $match: { 'stageHistory.completedAt': dateRange } }] : []),
      {
        $addFields: {
          durationHours: {
            $divide: [
              { $subtract: ['$stageHistory.completedAt', '$stageHistory.enteredAt'] },
              3_600_000,
            ],
          },
        },
      },
      {
        $lookup: {
          from: 'departments',
          localField: 'stageHistory.stage',
          foreignField: '_id',
          as: 'dept',
        },
      },
      { $unwind: { path: '$dept', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: { stageId: '$stageHistory.stage', stageName: '$dept.name', order: '$dept.order' },
          avgHours: { $avg: '$durationHours' },
          count: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          stageName: '$_id.stageName',
          order: '$_id.order',
          avgHours: { $round: ['$avgHours', 1] },
          count: 1,
        },
      },
      { $sort: { order: 1 } },
    ]);

    return results;
  }

  async getApprovalsPending(period: ActivityPeriod, actor: DashboardActor) {
    const projectIds = await this.getProjectIds(period, actor);
    const filter: Record<string, unknown> = { status: 'pending' };
    if (projectIds) filter.project = { $in: projectIds };

    const [list, count] = await Promise.all([
      this.approvalModel
        .find(filter)
        .populate('project', 'title')
        .populate('requestedBy', 'name')
        .sort({ createdAt: 1 })
        .limit(20)
        .lean(),
      this.approvalModel.countDocuments(filter),
    ]);

    return { count, list };
  }
}
