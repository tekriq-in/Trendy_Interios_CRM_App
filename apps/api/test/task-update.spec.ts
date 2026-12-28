import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { TasksService } from '../src/modules/tasks/tasks.service';
import { Task } from '../src/modules/tasks/schemas/task.schema';
import { Project } from '../src/modules/projects/schemas/project.schema';
import { User } from '../src/modules/users/schemas/user.schema';
import { ActivityLogService } from '../src/modules/activity-log/activity-log.service';
import { ProjectAccessService } from '../src/common/access/project-access.service';
import { PERMISSIONS } from '@ti/shared';
import { ForbiddenException } from '@nestjs/common';

describe('Task updates', () => {
  let service: TasksService;
  const taskId = new Types.ObjectId().toHexString();
  const actorId = new Types.ObjectId().toHexString();
  const projectId = new Types.ObjectId();
  const mockTaskModel = {
    findById: jest.fn(),
    findByIdAndUpdate: jest.fn(),
    create: jest.fn(),
  };
  const mockProjectModel = { findById: jest.fn(), findOne: jest.fn() };
  const mockUserModel = { find: jest.fn(), exists: jest.fn() };
  const mockAccess = {
    assertAccess: jest.fn().mockResolvedValue(undefined),
    hasReadAll: jest.fn().mockReturnValue(false),
    projectScopeFilter: jest.fn((actor: { _id: string; rolePermissions: string[] }): Record<string, unknown> =>
      actor.rolePermissions.includes(PERMISSIONS.PROJECTS_READ_ALL)
        ? {}
        : { assignedTeam: new Types.ObjectId(actor._id) }),
  };

  beforeEach(async () => {
    mockTaskModel.findById.mockResolvedValue({
      project: projectId,
      assignedTo: new Types.ObjectId(actorId),
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TasksService,
        { provide: getModelToken(Task.name), useValue: mockTaskModel },
        { provide: getModelToken(Project.name), useValue: mockProjectModel },
        { provide: getModelToken(User.name), useValue: mockUserModel },
        { provide: ActivityLogService, useValue: { record: jest.fn() } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: ProjectAccessService, useValue: mockAccess },
      ],
    }).compile();

    service = module.get<TasksService>(TasksService);
    jest.clearAllMocks();
  });

  it('updates a task title after trimming whitespace', async () => {
    mockTaskModel.findByIdAndUpdate.mockResolvedValue({ title: 'Tiles done' });

    await service.update(
      taskId,
      { title: '  Tiles done  ' },
      { _id: actorId, rolePermissions: [PERMISSIONS.TASKS_EDIT] },
    );

    expect(mockTaskModel.findByIdAndUpdate).toHaveBeenCalledWith(
      taskId,
      { title: 'Tiles done' },
      { new: true },
    );
  });

  it('rejects a blank task title', async () => {
    await expect(
      service.update(
        taskId,
        { title: '   ' },
        { _id: actorId, rolePermissions: [PERMISSIONS.TASKS_EDIT] },
      ),
    ).rejects.toThrow('task.title_required');

    expect(mockTaskModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('allows the current assignee to update task status', async () => {
    mockTaskModel.findById.mockResolvedValue({ project: projectId, assignedTo: new Types.ObjectId(actorId) });
    mockTaskModel.findByIdAndUpdate.mockResolvedValue({ status: 'in_progress' });

    await expect(service.update(
      taskId,
      { status: 'in_progress' },
      { _id: actorId, roleName: 'Employee', rolePermissions: [PERMISSIONS.TASKS_EDIT] },
    )).resolves.toEqual({ status: 'in_progress' });
  });

  it('returns forbidden when another employee changes status or attaches a task photo', async () => {
    const otherEmployeeId = new Types.ObjectId().toHexString();
    mockTaskModel.findById.mockResolvedValue({ project: projectId, assignedTo: new Types.ObjectId(actorId) });

    for (const action of [{ status: 'done' }, { photoId: new Types.ObjectId().toHexString() }]) {
      await expect(service.update(
        taskId,
        action,
        { _id: otherEmployeeId, roleName: 'Employee', rolePermissions: [PERMISSIONS.TASKS_EDIT] },
      )).rejects.toBeInstanceOf(ForbiddenException);
    }

    expect(mockTaskModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('moves task actions to the newly assigned employee immediately after reassignment', async () => {
    const newAssigneeId = new Types.ObjectId().toHexString();
    let currentAssigneeId = actorId;
    mockTaskModel.findById.mockImplementation(async () => ({
      project: projectId,
      assignedTo: new Types.ObjectId(currentAssigneeId),
    }));
    mockTaskModel.findByIdAndUpdate.mockImplementation(async (_id, update) => {
      if (update.assignedTo) currentAssigneeId = String(update.assignedTo);
      return { status: update.status ?? 'pending' };
    });

    await service.update(
      taskId,
      { assignedToId: newAssigneeId },
      { _id: new Types.ObjectId().toHexString(), roleName: 'GM', rolePermissions: [PERMISSIONS.TASKS_EDIT] },
    );

    await expect(service.update(
      taskId,
      { status: 'in_progress' },
      { _id: actorId, roleName: 'Employee', rolePermissions: [PERMISSIONS.TASKS_EDIT] },
    )).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.update(
      taskId,
      { status: 'in_progress' },
      { _id: newAssigneeId, roleName: 'Employee', rolePermissions: [PERMISSIONS.TASKS_EDIT] },
    )).resolves.toEqual({ status: 'in_progress' });
  });

  it('does not let another employee take over a task by reassigning it', async () => {
    const otherEmployeeId = new Types.ObjectId().toHexString();

    await expect(service.update(
      taskId,
      { assignedToId: otherEmployeeId },
      { _id: otherEmployeeId, roleName: 'Employee', rolePermissions: [PERMISSIONS.TASKS_EDIT] },
    )).rejects.toBeInstanceOf(ForbiddenException);

    expect(mockTaskModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it('returns only active employees in the selected department assigned to the project', async () => {
    const teamIds = [new Types.ObjectId(), new Types.ObjectId()];
    const employees = [{ _id: teamIds[0], name: 'Department employee' }];
    const projectQuery = { select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ assignedTeam: teamIds }) }) };
    const userQuery = {
      select: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(employees) }),
      }),
    };
    mockProjectModel.findOne.mockReturnValue(projectQuery);
    mockUserModel.find.mockReturnValue(userQuery);

    const result = await service.findTaskAssignees(
      projectId.toHexString(),
      new Types.ObjectId().toHexString(),
      { _id: actorId, rolePermissions: [] },
    );

    expect(result).toEqual(employees);
    expect(mockProjectModel.findOne).toHaveBeenCalledWith({
      _id: projectId,
      assignedTeam: new Types.ObjectId(actorId),
    });
    expect(mockUserModel.find).toHaveBeenCalledWith({
      _id: { $in: teamIds },
      department: expect.any(Types.ObjectId),
      isActive: true,
    });
  });

  it('rejects task creation when the assignee is not active in the department and project', async () => {
    const assignedToId = new Types.ObjectId().toHexString();
    const departmentId = new Types.ObjectId().toHexString();
    const projectQuery = {
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({ assignedTeam: [new Types.ObjectId(assignedToId)] }),
      }),
    };
    mockProjectModel.findById.mockReturnValue(projectQuery);
    mockUserModel.exists.mockResolvedValue(null);

    await expect(service.create(
      projectId.toHexString(),
      { title: 'Install tiles', departmentId, assignedToId },
      { _id: actorId, rolePermissions: [] },
    )).rejects.toThrow('task.assignee_not_in_project_department');

    expect(mockTaskModel.create).not.toHaveBeenCalled();
  });

  it('uses Department Head department scope and filters assignees to that department and project', async () => {
    const departmentId = new Types.ObjectId();
    const teamIds = [new Types.ObjectId()];
    const employees = [{ _id: teamIds[0], name: 'Department employee' }];
    mockAccess.projectScopeFilter.mockReturnValue({
      $or: [
        { currentStage: departmentId },
        { assignedTeam: new Types.ObjectId(actorId) },
      ],
    });
    mockProjectModel.findOne.mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ assignedTeam: teamIds }) }),
    });
    mockUserModel.find.mockReturnValue({
      select: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(employees) }),
      }),
    });

    await expect(service.findTaskAssignees(
      projectId.toHexString(),
      departmentId.toHexString(),
      { _id: actorId, rolePermissions: [], roleName: 'Department Head', department: departmentId },
    )).resolves.toEqual(employees);

    expect(mockProjectModel.findOne).toHaveBeenCalledWith({
      _id: projectId,
      $or: [
        { currentStage: departmentId },
        { assignedTeam: new Types.ObjectId(actorId) },
      ],
    });
    expect(mockUserModel.find).toHaveBeenCalledWith({
      _id: { $in: teamIds },
      department: departmentId,
      isActive: true,
    });
  });

  it('does not allow a Department Head to request employees from another department', async () => {
    const ownDepartmentId = new Types.ObjectId();
    const otherDepartmentId = new Types.ObjectId();

    await expect(service.findTaskAssignees(
      projectId.toHexString(),
      otherDepartmentId.toHexString(),
      { _id: actorId, rolePermissions: [], roleName: 'Department Head', department: ownDepartmentId },
    )).rejects.toThrow('task.department_not_allowed');

    expect(mockProjectModel.findOne).not.toHaveBeenCalled();
    expect(mockUserModel.find).not.toHaveBeenCalled();
  });

  it('creates a Department Head task only for an active project member in their own department', async () => {
    const departmentId = new Types.ObjectId();
    const assignedToId = new Types.ObjectId();
    mockProjectModel.findById.mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ assignedTeam: [assignedToId] }) }),
    });
    mockUserModel.exists.mockResolvedValue({ _id: assignedToId });
    mockTaskModel.create.mockResolvedValue({ _id: new Types.ObjectId() });

    await service.create(
      projectId.toHexString(),
      { title: 'Measure room', departmentId: departmentId.toHexString(), assignedToId: assignedToId.toHexString() },
      { _id: actorId, rolePermissions: [PERMISSIONS.TASKS_CREATE], roleName: 'Department Head', department: departmentId },
    );

    expect(mockAccess.assertAccess).toHaveBeenCalledWith(projectId.toHexString(), expect.objectContaining({
      roleName: 'Department Head',
      department: departmentId.toHexString(),
    }));
    expect(mockUserModel.exists).toHaveBeenCalledWith({
      _id: assignedToId,
      department: departmentId,
      isActive: true,
    });
    expect(mockTaskModel.create).toHaveBeenCalled();
  });

  it('rejects a Department Head task assigned to another department', async () => {
    const ownDepartmentId = new Types.ObjectId();
    const otherDepartmentId = new Types.ObjectId();

    await expect(service.create(
      projectId.toHexString(),
      { title: 'Measure room', departmentId: otherDepartmentId.toHexString(), assignedToId: new Types.ObjectId().toHexString() },
      { _id: actorId, rolePermissions: [PERMISSIONS.TASKS_CREATE], roleName: 'Department Head', department: ownDepartmentId },
    )).rejects.toThrow('task.department_not_allowed');

    expect(mockTaskModel.create).not.toHaveBeenCalled();
  });
});
