import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { TasksService } from '../src/modules/tasks/tasks.service';
import { Task } from '../src/modules/tasks/schemas/task.schema';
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
  };
  const mockAccess = { assertAccess: jest.fn().mockResolvedValue(undefined) };

  beforeEach(async () => {
    mockTaskModel.findById.mockResolvedValue({
      project: projectId,
      assignedTo: new Types.ObjectId(actorId),
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TasksService,
        { provide: getModelToken(Task.name), useValue: mockTaskModel },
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
});
