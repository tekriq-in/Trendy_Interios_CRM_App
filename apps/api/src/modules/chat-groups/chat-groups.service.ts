import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PERMISSIONS } from '@ti/shared';
import { ChatGroup, ChatGroupDocument, ChatGroupType } from './chat-group.schema';
import { Message } from '../messages/messages.schema';
import { Department, DepartmentDocument } from '../departments/schemas/department.schema';
import { User, UserDocument } from '../users/schemas/user.schema';

export interface CreateGroupDto {
  name: string;
  memberIds: string[];
}

@Injectable()
export class ChatGroupsService {
  constructor(
    @InjectModel(ChatGroup.name) private groupModel: Model<ChatGroupDocument>,
    @InjectModel(Message.name) private messageModel: Model<Message & { _id: unknown }>,
    @InjectModel(Department.name) private departmentModel: Model<DepartmentDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
  ) {}

  /**
   * May this user read and write this channel? Same rule as the message history
   * endpoint: members of the group; anyone for department chats; roles that can read
   * all projects (MD, GM). A channel with no active group is closed to everyone, so a
   * made-up channel name cannot be joined to listen in or post.
   */
  async canAccessChannel(userId: string, canReadAll: boolean, channel: string): Promise<boolean> {
    const group = await this.groupModel
      .findOne({ channel, isActive: true })
      .select('type members')
      .lean();
    if (!group) return false;
    if (group.type === 'department' || canReadAll) return true;
    return group.members.some((member: Types.ObjectId) => String(member) === userId);
  }

  async findForUser(userId: string): Promise<(ChatGroupDocument & { lastMessage?: { body: string; senderName: string; createdAt: string } | null })[]> {
    // Department groups are common channels — return all of them regardless of membership.
    // For all other types (project, individual, custom) return only groups the user belongs to.
    const groups = await this.groupModel.aggregate([
      {
        $match: {
          isActive: true,
          $or: [
            { members: new Types.ObjectId(userId) },
            { type: 'department' },
          ],
        },
      },
      { $sort: { updatedAt: -1 } },
      {
        $lookup: {
          from: 'users',
          let: { mids: '$members' },
          pipeline: [
            { $match: { $expr: { $in: ['$_id', '$$mids'] } } },
            { $project: { _id: 1, name: 1, email: 1 } },
          ],
          as: 'members',
        },
      },
      {
        $lookup: {
          from: 'projects',
          let: { pid: '$projectRef' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$pid'] } } },
            { $project: { _id: 1, title: 1 } },
          ],
          as: 'projectRefArr',
        },
      },
      {
        $lookup: {
          from: 'departments',
          let: { did: '$departmentRef' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$did'] } } },
            { $project: { _id: 1, name: 1 } },
          ],
          as: 'departmentRefArr',
        },
      },
      {
        $addFields: {
          projectRef: { $arrayElemAt: ['$projectRefArr', 0] },
          departmentRef: { $arrayElemAt: ['$departmentRefArr', 0] },
        },
      },
      { $unset: ['projectRefArr', 'departmentRefArr'] },
    ]) as unknown as ChatGroupDocument[];

    // Attach the most recent message per group in one bulk query
    const channels = groups.map((g) => g.channel);
    const lastMessages = await (this.messageModel as unknown as Model<{ channel: string; body: string; sender: Types.ObjectId; createdAt: Date }>)
      .aggregate([
        { $match: { channel: { $in: channels }, isDeleted: { $ne: true } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$channel', body: { $first: '$body' }, sender: { $first: '$sender' }, senderId: { $first: { $toString: '$sender' } }, createdAt: { $first: '$createdAt' } } },
        // Pipeline lookup handles both ObjectId and string sender values
        {
          $lookup: {
            from: 'users',
            let: { sid: '$senderId' },
            pipeline: [
              { $match: { $expr: { $eq: [{ $toString: '$_id' }, '$$sid'] } } },
              { $project: { name: 1, _id: 0 } },
            ],
            as: 'senderUser',
          },
        },
        {
          $project: {
            _id: 1,
            body: 1,
            createdAt: 1,
            senderId: 1,
            senderName: {
              $ifNull: [{ $arrayElemAt: ['$senderUser.name', 0] }, { $ifNull: ['$senderId', 'Unknown'] }],
            },
          },
        },
      ]);

    const lastMsgMap = new Map(lastMessages.map((m: { _id: string; body: string; senderName: string; senderId: string; createdAt: Date }) => [
      m._id,
      {
        body: m.body,
        senderName: m.senderId === userId ? 'You' : (m.senderName || 'Unknown'),
        createdAt: m.createdAt?.toISOString?.() ?? String(m.createdAt),
      },
    ]));

    return groups.map((g) => {
      let displayName: string | undefined;
      if (g.type === 'individual') {
        const members = g.members as unknown as Array<{ _id: unknown; name?: string }>;
        const other = members.find((m) => String(m._id) !== userId);
        displayName = other?.name ?? members[0]?.name;
      }
      return Object.assign(g, {
        lastMessage: lastMsgMap.get(g.channel) ?? null,
        ...(displayName ? { displayName } : {}),
      });
    });
  }

  async create(dto: CreateGroupDto, creatorId: string): Promise<ChatGroupDocument> {
    if (typeof dto.name !== 'string' || !dto.name.trim()) {
      throw new BadRequestException('chat_group.name_required');
    }
    const requested: unknown = dto.memberIds ?? [];
    if (
      !Array.isArray(requested) ||
      !requested.every((id) => typeof id === 'string' && Types.ObjectId.isValid(id))
    ) {
      throw new BadRequestException('validation.invalid_id');
    }
    const memberIds = [...new Set([creatorId, ...(requested as string[])])];
    const group = await this.groupModel.create({
      name: dto.name,
      type: 'custom' as ChatGroupType,
      channel: `group:${new Types.ObjectId().toHexString()}`,
      members: memberIds.map((id) => new Types.ObjectId(id)),
      isAutoCreated: false,
      createdBy: new Types.ObjectId(creatorId),
    });
    await group.populate('members', 'name email');
    return group;
  }

  /**
   * Entry point for "message this person": validates the target before a DM
   * group is created. Previously any string was accepted, so a typo or a
   * deleted user produced an orphan chat group with a member that never exists.
   */
  async openDirectMessage(requesterId: string, targetUserId: string): Promise<ChatGroupDocument> {
    if (!Types.ObjectId.isValid(targetUserId)) {
      throw new BadRequestException('validation.invalid_id');
    }
    if (String(targetUserId) === String(requesterId)) {
      throw new BadRequestException('chat_group.cannot_dm_self');
    }
    const target = await this.userModel.exists({ _id: targetUserId, isActive: true });
    if (!target) throw new NotFoundException('user.not_found');
    return this.findOrCreateDM(requesterId, targetUserId);
  }

  async findOrCreateDM(userId1: string, userId2: string): Promise<ChatGroupDocument> {
    // Canonical DM channel — sort IDs so order doesn't matter
    const [a, b] = [userId1, userId2].sort();
    const channel = `dm:${a}_${b}`;

    const existing = await this.groupModel.findOne({ channel }).populate('members', 'name email');
    if (existing) return existing as unknown as ChatGroupDocument;

    const created = await this.groupModel.create({
      name: `DM`,
      type: 'individual' as ChatGroupType,
      channel,
      members: [new Types.ObjectId(userId1), new Types.ObjectId(userId2)],
      isAutoCreated: true,
      createdBy: new Types.ObjectId(userId1),
    });
    await created.populate('members', 'name email');
    return created as unknown as ChatGroupDocument;
  }

  async autoCreateForProject(
    projectId: string,
    projectTitle: string,
    memberIds: string[],
    creatorId: string,
  ): Promise<ChatGroupDocument> {
    const channel = `project:${projectId}`;
    const existing = await this.groupModel.findOne({ channel });
    if (existing) {
      // Update members if project team changed
      await this.groupModel.findByIdAndUpdate(existing._id, {
        members: memberIds.map((id) => new Types.ObjectId(id)),
        name: projectTitle,
      });
      return existing as unknown as ChatGroupDocument;
    }

    return this.groupModel.create({
      name: projectTitle,
      type: 'project' as ChatGroupType,
      channel,
      projectRef: new Types.ObjectId(projectId),
      members: memberIds.map((id) => new Types.ObjectId(id)),
      isAutoCreated: true,
      createdBy: new Types.ObjectId(creatorId),
    }) as unknown as ChatGroupDocument;
  }

  async autoCreateForDepartment(
    deptId: string,
    deptName: string,
  ): Promise<ChatGroupDocument> {
    const channel = `dept:${deptId}`;
    const existing = await this.groupModel.findOne({ channel });
    if (existing) return existing as unknown as ChatGroupDocument;

    return this.groupModel.create({
      name: deptName,
      type: 'department' as ChatGroupType,
      channel,
      departmentRef: new Types.ObjectId(deptId),
      members: [],
      isAutoCreated: true,
    }) as unknown as ChatGroupDocument;
  }

  async addDepartmentMember(deptId: string, userId: string): Promise<void> {
    const existingGroup = await this.groupModel.findOne({ channel: `dept:${deptId}` });
    let groupId: string;
    if (existingGroup) {
      groupId = String(existingGroup._id);
    } else {
      const department = await this.departmentModel.findById(deptId).select('name').lean();
      if (!department) throw new NotFoundException('department.not_found');
      const group = await this.autoCreateForDepartment(deptId, department.name);
      groupId = String(group._id);
    }

    await this.groupModel.findByIdAndUpdate(groupId, {
      $addToSet: { members: new Types.ObjectId(userId) },
    });
  }

  async removeDepartmentMember(deptId: string, userId: string): Promise<void> {
    await this.groupModel.findOneAndUpdate(
      { channel: `dept:${deptId}` },
      { $pull: { members: new Types.ObjectId(userId) } },
    );
  }

  async addMember(
    groupId: string,
    userId: string,
    actorId: string,
    actorPermissions: string[] = [],
  ): Promise<ChatGroupDocument> {
    const group = await this.groupModel.findById(groupId);
    if (!group) throw new NotFoundException('chat_group.not_found');
    // Only department chats are open to self-join. Every other group can be changed only by
    // a member or a read-all role (MD, GM); direct messages stay between their two people.
    const isDepartmentSelfJoin = group.type === 'department' && userId === actorId;
    if (!isDepartmentSelfJoin) {
      if (group.type === 'individual') throw new ForbiddenException('chat_group.not_member');
      const mayManage =
        actorPermissions.includes(PERMISSIONS.PROJECTS_READ_ALL) ||
        group.members.some((m) => String(m) === actorId);
      if (!mayManage) throw new ForbiddenException('chat_group.not_member');
    }
    await this.groupModel.findByIdAndUpdate(groupId, {
      $addToSet: { members: new Types.ObjectId(userId) },
    });
    return this.groupModel
      .findById(groupId)
      .populate('members', 'name email')
      .lean() as unknown as ChatGroupDocument;
  }

  async removeMember(
    groupId: string,
    userId: string,
    actorId: string,
    actorPermissions: string[] = [],
  ): Promise<void> {
    const group = await this.groupModel.findById(groupId);
    if (!group) throw new NotFoundException('chat_group.not_found');
    // Members can remove themselves from any group type (self-leave).
    const isSelfLeave = userId === actorId;
    const canManageDepartmentMembers = actorPermissions.includes(PERMISSIONS.USERS_EDIT);
    if (!isSelfLeave && group.type === 'department' && !canManageDepartmentMembers) {
      throw new ForbiddenException('auth.insufficient_permissions');
    }
    if (
      !isSelfLeave &&
      group.type !== 'custom' &&
      group.type !== 'department' &&
      !group.members.some((m) => String(m) === actorId)
    ) {
      throw new ForbiddenException('chat_group.not_member');
    }
    await this.groupModel.findByIdAndUpdate(groupId, {
      $pull: { members: new Types.ObjectId(userId) },
    });
  }

  async joinGroup(
    groupId: string,
    userId: string,
    actorPermissions: string[] = [],
  ): Promise<ChatGroupDocument> {
    return this.addMember(groupId, userId, userId, actorPermissions);
  }

  async leaveGroup(groupId: string, userId: string): Promise<void> {
    return this.removeMember(groupId, userId, userId);
  }

  async findById(
    id: string,
    actor: { _id: string; rolePermissions?: string[] },
  ): Promise<(Omit<ChatGroupDocument, 'members'> & { members: Array<Record<string, unknown>> }) | null> {
    const group = await this.groupModel
      .findById(id)
      .populate('projectRef', 'title')
      .populate('departmentRef', 'name')
      .lean() as unknown as (Omit<ChatGroupDocument, 'members'> & { members: Types.ObjectId[] }) | null;
    if (!group || group.isActive === false) return null;

    const memberIds = (group.members ?? []).map(String);
    const canReadAll = actor.rolePermissions?.includes(PERMISSIONS.PROJECTS_READ_ALL) ?? false;
    if (group.type !== 'department' && !canReadAll && !memberIds.includes(actor._id)) {
      throw new ForbiddenException('chat_group.not_member');
    }

    const departmentRef = group.departmentRef as unknown;
    const departmentId = departmentRef && typeof departmentRef === 'object' && '_id' in departmentRef
      ? (departmentRef as { _id: unknown })._id
      : departmentRef;
    const memberFilter = group.type === 'department' && departmentId
      ? { department: departmentId, isActive: true }
      : { _id: { $in: group.members ?? [] } };
    const populatedMembers = await this.userModel
      .find(memberFilter)
      .select('name email department')
      .populate('department', 'name')
      .lean() as unknown as Array<Record<string, unknown>>;

    const uniqueMembers = new Map<string, Record<string, unknown>>();
    populatedMembers.forEach((member) => {
      const memberId = member._id ? String(member._id) : '';
      if (memberId && memberId !== 'undefined' && !uniqueMembers.has(memberId)) {
        uniqueMembers.set(memberId, member);
      }
    });
    return { ...group, members: [...uniqueMembers.values()] } as unknown as Omit<ChatGroupDocument, 'members'> & { members: Array<Record<string, unknown>> };
  }

  async findByChannel(channel: string): Promise<ChatGroupDocument | null> {
    return this.groupModel
      .findOne({ channel, isActive: true })
      .populate('members', 'name email fcmToken')
      .lean() as unknown as ChatGroupDocument | null;
  }
}
