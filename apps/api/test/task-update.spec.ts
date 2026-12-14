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
});
