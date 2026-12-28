import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { PERMISSIONS } from '@ti/shared';
import { ProjectAccessService } from '../src/common/access/project-access.service';
import { ChatGroupsService } from '../src/modules/chat-groups/chat-groups.service';
import { ClientsService } from '../src/modules/clients/clients.service';
import { MessagesController } from '../src/modules/messages/messages.controller';
import { MessagesGateway } from '../src/modules/messages/messages.gateway';

const me = new Types.ObjectId().toHexString();
const other = new Types.ObjectId().toHexString();
const employee = { _id: me, rolePermissions: [PERMISSIONS.PROJECTS_READ_OWN], roleName: 'Employee' };
const md = { _id: me, rolePermissions: [PERMISSIONS.PROJECTS_READ_ALL], roleName: 'MD' };
const lean = (value: unknown) => ({
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockResolvedValue(value),
});

describe('socket join_project', () => {
  const projectId = new Types.ObjectId().toHexString();

  function setup(assigned: boolean, user: object = { isActive: true }) {
    const projectModel = { exists: jest.fn().mockResolvedValue(assigned ? { _id: projectId } : null) };
    const userModel = { findById: jest.fn().mockReturnValue(lean({ role: 'r', ...user })) };
    const roleModel = {
      findById: jest.fn().mockReturnValue(lean({ name: 'Employee', permissions: employee.rolePermissions })),
    };
    const gateway = new MessagesGateway(
      {} as never,
      {} as never,
      userModel as never,
      roleModel as never,
      {} as never,
      {} as never,
      new ProjectAccessService(projectModel as never),
    );
    const socket = { data: { userId: me }, join: jest.fn(), disconnect: jest.fn() };
    return { gateway, socket, projectModel };
  }

  it('refuses a project the user is not assigned to', async () => {
    const { gateway, socket, projectModel } = setup(false);
    const result = await gateway.handleJoinProject(socket as never, projectId);
    expect(result).toEqual({ event: 'error', data: 'project.not_found' });
    expect(socket.join).not.toHaveBeenCalled();
    expect(projectModel.exists).toHaveBeenCalledWith(
      expect.objectContaining({ assignedTeam: new Types.ObjectId(me) }),
    );
  });

  it('refuses a deactivated user', async () => {
    const { gateway, socket } = setup(true, { isActive: false });
    await gateway.handleJoinProject(socket as never, projectId);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('joins an assigned project', async () => {
    const { gateway, socket } = setup(true);
    await gateway.handleJoinProject(socket as never, projectId);
    expect(socket.join).toHaveBeenCalledWith(`project-events:${projectId}`);
    expect(socket.join).not.toHaveBeenCalledWith(`project:${projectId}`);
  });

  it('sends project events to the events room, not the chat channel', () => {
    const { gateway } = setup(true);
    const to = jest.fn().mockReturnValue({ emit: jest.fn() });
    gateway.server = { to } as never;
    gateway.handleHandoverUpdate({ projectId, handoverId: 'h', status: 's' });
    gateway.handleProgressUpdate({ projectId, progressPct: 1 });
    gateway.handleStageChanged({ projectId, nextStageId: 'n', progressPct: 1 });
    expect(to.mock.calls).toEqual(Array(3).fill([`project-events:${projectId}`]));
  });
});

describe('ChatGroupsService.addMember isolation', () => {
  function setup(type: string, members: string[]) {
    const group = { type, members: members.map((id) => new Types.ObjectId(id)) };
    const groupModel = {
      findById: jest
        .fn()
        .mockResolvedValueOnce(group)
        .mockReturnValue({ populate: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(group) }),
      findByIdAndUpdate: jest.fn(),
    };
    const service = new ChatGroupsService(groupModel as never, {} as never, {} as never, {} as never);
    return { service, groupModel };
  }

  it.each(['project', 'custom', 'individual'])('refuses self-join to a %s group', async (type) => {
    const { service, groupModel } = setup(type, [other]);
    await expect(service.joinGroup('g', me)).rejects.toBeInstanceOf(ForbiddenException);
    expect(groupModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('refuses a non-member adding someone else to a custom group', async () => {
    const { service, groupModel } = setup('custom', []);
    await expect(service.addMember('g', other, me)).rejects.toBeInstanceOf(ForbiddenException);
    expect(groupModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('refuses adding a third person to a direct message', async () => {
    const { service, groupModel } = setup('individual', [me]);
    await expect(service.addMember('g', other, me)).rejects.toBeInstanceOf(ForbiddenException);
    expect(groupModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('still allows department self-join, members adding, and read-all roles', async () => {
    for (const [type, members, target, permissions] of [
      ['department', [], me, []],
      ['project', [me], other, []],
      ['custom', [], me, md.rolePermissions],
    ] as const) {
      const { service, groupModel } = setup(type, [...members]);
      await service.addMember('g', target, me, [...permissions]);
      expect(groupModel.findByIdAndUpdate).toHaveBeenCalledTimes(1);
    }
  });
});

describe('message history without an active group', () => {
  it.each([employee, md])('is refused and reads no messages ($roleName)', async (actor) => {
    const groupModel = { findOne: jest.fn().mockReturnValue(lean(null)) };
    const messageModel = { find: jest.fn(), countDocuments: jest.fn() };
    const chatGroups = new ChatGroupsService(groupModel as never, {} as never, {} as never, {} as never);
    const controller = new MessagesController(
      messageModel as never,
      groupModel as never,
      {} as never,
      chatGroups,
    );
    await expect(controller.history('project:gone', '1', '50', actor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(messageModel.find).not.toHaveBeenCalled();
  });
});

describe('ClientsService visibility', () => {
  const ownClient = new Types.ObjectId();

  function setup() {
    const clientModel = {
      find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) }),
      exists: jest.fn().mockResolvedValue(null),
      findById: jest.fn(),
      findByIdAndUpdate: jest.fn(),
    };
    const projectModel = {
      find: jest.fn().mockReturnValue(lean([{ _id: 'p1' }])),
      distinct: jest.fn().mockResolvedValue([ownClient]),
    };
    const none = {} as never;
    const service = new ClientsService(
      clientModel as never, projectModel as never,
      none, none, none, none, none, none, none, none, none, none, none, none,
      new ProjectAccessService(projectModel as never),
    );
    return { service, clientModel, projectModel };
  }

  it('limits an employee list to clients of visible projects, even when searching', async () => {
    const { service, clientModel, projectModel } = setup();
    await service.findAll(employee, { search: '98' });
    expect(projectModel.distinct).toHaveBeenCalledWith('client', { _id: { $in: ['p1'] } });
    const filter = clientModel.find.mock.calls[0][0];
    expect(filter.$and).toEqual([{ $or: [{ _id: { $in: [ownClient] } }] }]);
    expect(filter.$or).toHaveLength(2);
  });

  it('limits the creator exception to clients without any project', async () => {
    const { service, clientModel, projectModel } = setup();
    const taken = new Types.ObjectId();
    projectModel.distinct.mockImplementation((_field: string, filter?: object) =>
      Promise.resolve(filter ? [ownClient] : [ownClient, taken]),
    );
    await service.findAll({
      ...employee,
      rolePermissions: [...employee.rolePermissions, PERMISSIONS.CLIENTS_CREATE],
    });
    expect(clientModel.find.mock.calls[0][0].$and).toEqual([
      {
        $or: [
          { _id: { $in: [ownClient] } },
          { createdBy: new Types.ObjectId(me), _id: { $nin: [ownClient, taken] } },
        ],
      },
    ]);
  });

  it('does not restrict read-all roles', async () => {
    const { service, clientModel } = setup();
    await service.findAll(md);
    expect(clientModel.find.mock.calls[0][0].$and).toEqual([{}]);
  });

  it('404s on reading or changing a client the employee cannot see', async () => {
    const { service, clientModel } = setup();
    const id = new Types.ObjectId().toHexString();
    await expect(service.findById(id, employee)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(id, {}, employee)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.deactivate(id, employee)).rejects.toBeInstanceOf(NotFoundException);
    expect(clientModel.findById).not.toHaveBeenCalled();
    expect(clientModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });
});
