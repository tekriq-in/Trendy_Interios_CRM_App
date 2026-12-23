import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { BlockersService } from '../src/modules/blockers/blockers.service';
import { ActivityLogService } from '../src/modules/activity-log/activity-log.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PERMISSIONS } from '@ti/shared';
import { ProjectAccessService } from '../src/common/access/project-access.service';

const mockBlockerModel = {
  find: jest.fn(),
  findById: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  create: jest.fn(),
  findOne: jest.fn(),
};

const mockProjectModel = {
  find: jest.fn(),
};
const mockUserModel = { find: jest.fn(), findById: jest.fn(), findOne: jest.fn() };
const mockRoleModel = { findOne: jest.fn() };

const allowAllAccess = {
  assertAccess: jest.fn().mockResolvedValue(undefined),
  visibleProjectIds: jest.fn().mockResolvedValue(null),
};

describe('BlockersService', () => {
  let service: BlockersService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BlockersService,
        { provide: getModelToken('Blocker'), useValue: mockBlockerModel },
        { provide: getModelToken('Project'), useValue: mockProjectModel },
        { provide: getModelToken('User'), useValue: mockUserModel },
        { provide: getModelToken('Role'), useValue: mockRoleModel },
        { provide: ActivityLogService, useValue: { record: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: ProjectAccessService, useValue: allowAllAccess },
      ],
    }).compile();

    service = module.get<BlockersService>(BlockersService);
    jest.clearAllMocks();
  });

  it('limits employee blockers to their assigned projects', async () => {
    const userId = new Types.ObjectId().toHexString();
    const projectId = new Types.ObjectId();
    const blockerQuery = {
      populate: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };
    mockProjectModel.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([{ _id: projectId }]),
    });
    mockBlockerModel.find.mockReturnValue(blockerQuery);

    await service.findAll({ _id: userId, rolePermissions: [] }, 'open');

    expect(mockProjectModel.find).toHaveBeenCalledWith({
      assignedTeam: new Types.ObjectId(userId),
    });
    expect(mockBlockerModel.find).toHaveBeenCalledWith({
      status: 'open',
      $or: [
        { resolver: new Types.ObjectId(userId) },
        { project: { $in: [projectId] } },
      ],
    });
  });

  it('returns no blockers when an employee has no assigned projects', async () => {
    mockProjectModel.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });

    const result = await service.findAll({ _id: new Types.ObjectId().toHexString(), rolePermissions: [] });

    expect(result).toEqual([]);
    expect(mockBlockerModel.find).toHaveBeenCalledWith({
      $or: [{ resolver: expect.any(Types.ObjectId) }],
    });
  });

  it('keeps the full blocker list for users with read-all permission', async () => {
    const blockerQuery = {
      populate: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };
    mockBlockerModel.find.mockReturnValue(blockerQuery);

    await service.findAll({
      _id: new Types.ObjectId().toHexString(),
      rolePermissions: [PERMISSIONS.PROJECTS_READ_ALL],
    });

    expect(mockProjectModel.find).not.toHaveBeenCalled();
    expect(mockBlockerModel.find).toHaveBeenCalledWith({});
  });

  it('keeps blockers with a deleted reporter from failing the list response', async () => {
    const blocker = {
      _id: new Types.ObjectId(),
      project: null,
      raisedBy: null,
      resolver: null,
    };
    mockBlockerModel.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([blocker]),
    });

    const result = await service.findAll({
      _id: new Types.ObjectId().toHexString(),
      rolePermissions: [PERMISSIONS.PROJECTS_READ_ALL],
    });

    expect(result).toEqual([blocker]);
  });

  it('shows a Department Head blockers raised by employees in their department', async () => {
    const departmentId = new Types.ObjectId();
    const employeeIds = [new Types.ObjectId(), new Types.ObjectId()];
    const blockerQuery = {
      populate: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };
    mockUserModel.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(employeeIds.map((_id) => ({ _id }))),
    });
    mockBlockerModel.find.mockReturnValue(blockerQuery);

    await service.findAll({
      _id: new Types.ObjectId().toHexString(),
      roleName: 'Department Head',
      department: departmentId,
      rolePermissions: [PERMISSIONS.PROJECTS_READ_OWN],
    }, 'open');

    expect(mockUserModel.find).toHaveBeenCalledWith({ department: departmentId });
    expect(mockProjectModel.find).not.toHaveBeenCalled();
    expect(mockBlockerModel.find).toHaveBeenCalledWith({
      status: 'open',
      $or: [
        { resolver: expect.any(Types.ObjectId) },
        { raisedBy: { $in: employeeIds } },
      ],
    });
  });

  it('allows only the designated higher authority to resolve a blocker', async () => {
    const reporterId = new Types.ObjectId();
    const resolverId = new Types.ObjectId();
    const blockerId = new Types.ObjectId();
    const projectId = new Types.ObjectId();
    mockBlockerModel.findById.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ project: projectId, raisedBy: reporterId, resolver: resolverId, status: 'open' }),
    });
    mockBlockerModel.findByIdAndUpdate.mockResolvedValue({ _id: blockerId, status: 'resolved' });

    await expect(service.resolve(blockerId.toHexString(), {
      _id: reporterId.toHexString(),
      rolePermissions: [PERMISSIONS.BLOCKERS_RESOLVE],
    })).rejects.toThrow('blocker.not_assigned_to_resolver');
    expect(mockBlockerModel.findByIdAndUpdate).not.toHaveBeenCalled();

    await service.resolve(blockerId.toHexString(), {
      _id: resolverId.toHexString(),
      rolePermissions: [],
    });
    expect(mockBlockerModel.findByIdAndUpdate).toHaveBeenCalledWith(
      blockerId.toHexString(),
      expect.objectContaining({ status: 'resolved', resolvedBy: resolverId }),
      { new: true },
    );
  });

  it('routes Employee blockers to their department Head ahead of reportsTo', async () => {
    const employeeId = new Types.ObjectId();
    const departmentId = new Types.ObjectId();
    const headRoleId = new Types.ObjectId();
    const departmentHeadId = new Types.ObjectId();
    mockUserModel.findById.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({
        reportsTo: new Types.ObjectId(),
        department: departmentId,
        role: { name: 'Employee' },
      }),
    });
    mockRoleModel.findOne.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ _id: headRoleId }),
    });
    mockUserModel.findOne.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ _id: departmentHeadId }),
    });
    mockBlockerModel.create = jest.fn().mockResolvedValue({ _id: new Types.ObjectId() });
    mockBlockerModel.findOne = jest.fn().mockResolvedValue(null);

    await service.raise({ projectId: new Types.ObjectId().toHexString(), title: 'Supply delay', type: 'internal' }, {
      _id: employeeId.toHexString(),
      rolePermissions: [PERMISSIONS.BLOCKERS_RAISE],
    });

    expect(mockUserModel.findOne).toHaveBeenCalledWith({
      department: departmentId,
      role: headRoleId,
      isActive: true,
    });
    expect(mockBlockerModel.create).toHaveBeenCalledWith(expect.objectContaining({ resolver: departmentHeadId }));
  });

  it('routes Department Head blockers to their immediate reporting authority', async () => {
    const headId = new Types.ObjectId();
    const authorityId = new Types.ObjectId();
    mockUserModel.findById.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ reportsTo: authorityId, role: { name: 'Department Head' } }),
    });
    mockUserModel.findOne.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue({ _id: authorityId }),
    });
    mockBlockerModel.create = jest.fn().mockResolvedValue({ _id: new Types.ObjectId() });
    mockBlockerModel.findOne = jest.fn().mockResolvedValue(null);

    await service.raise({ projectId: new Types.ObjectId().toHexString(), title: 'Need approval', type: 'internal' }, {
      _id: headId.toHexString(),
      rolePermissions: [PERMISSIONS.BLOCKERS_RAISE],
    });

    expect(mockUserModel.findOne).toHaveBeenCalledWith({ _id: authorityId, isActive: true });
    expect(mockBlockerModel.create).toHaveBeenCalledWith(expect.objectContaining({ resolver: authorityId }));
  });
});
