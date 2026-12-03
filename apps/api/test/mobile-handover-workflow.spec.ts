import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ProjectsService } from '../src/modules/projects/projects.service';
import { Project, ProjectDocument } from '../src/modules/projects/schemas/project.schema';
import { User } from '../src/modules/users/schemas/user.schema';
import { ActivityLogService } from '../src/modules/activity-log/activity-log.service';
import { ChatGroupsService } from '../src/modules/chat-groups/chat-groups.service';
import { HandoversService } from '../src/modules/handovers/handovers.service';
import { PERMISSIONS } from '@ti/shared';

describe('Mobile handover workflow', () => {
  let service: ProjectsService;
  const projectId = new Types.ObjectId().toHexString();
  const fromStageId = new Types.ObjectId();
  const toStageId = new Types.ObjectId();
  const requestId = 'mobile-handover-request';
  let project: ProjectDocument;
  let departmentQuery: {
    select: jest.Mock;
    lean: jest.Mock;
  };
  let departmentModel: { find: jest.Mock; findById: jest.Mock };
  let projectModel: { findById: jest.Mock; db: { model: jest.Mock } };
  let handovers: {
    assertProjectAccess: jest.Mock;
    findByClientRequestId: jest.Mock;
    raiseFromMobile: jest.Mock;
    approveFromMobile: jest.Mock;
    createDraft: jest.Mock;
  };
  let eventEmitter: { emit: jest.Mock };

  beforeEach(async () => {
    project = {
      status: 'active',
      currentStage: fromStageId,
      stageHistory: [{ stage: fromStageId, enteredAt: new Date() }],
      stageWeights: new Map(),
      progressPct: 0,
      save: jest.fn().mockResolvedValue(undefined),
    } as unknown as ProjectDocument;

    departmentQuery = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn(),
    };
    departmentModel = {
      find: jest.fn().mockReturnValue(departmentQuery),
      findById: jest.fn().mockReturnValue(departmentQuery),
    };
    departmentQuery.lean.mockImplementation(() => {
      const lastFind = departmentModel.find.mock.calls.length > 0;
      return Promise.resolve(lastFind
        ? [
            { _id: fromStageId, name: 'Enquiry' },
            { _id: toStageId, name: 'Measurement' },
          ]
        : { isActive: true });
    });

    projectModel = {
      findById: jest.fn().mockResolvedValue(project),
      db: { model: jest.fn().mockReturnValue(departmentModel) },
    };
    handovers = {
      assertProjectAccess: jest.fn().mockResolvedValue(undefined),
      findByClientRequestId: jest.fn().mockResolvedValue(null),
      raiseFromMobile: jest.fn(),
      approveFromMobile: jest.fn(),
      createDraft: jest.fn().mockResolvedValue(undefined),
    };
    eventEmitter = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: getModelToken(Project.name), useValue: projectModel },
        { provide: getModelToken(User.name), useValue: {} },
        { provide: ActivityLogService, useValue: { record: jest.fn() } },
        { provide: EventEmitter2, useValue: eventEmitter },
        { provide: ChatGroupsService, useValue: {} },
        { provide: HandoversService, useValue: handovers },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
    jest.clearAllMocks();
  });

  it('auto-approves an admin mobile handover and advances the project exactly once', async () => {
    const existing = {
      project: new Types.ObjectId(projectId),
      fromDepartment: fromStageId,
      toDepartment: toStageId,
    };
    handovers.findByClientRequestId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existing);
    handovers.raiseFromMobile.mockResolvedValue({
      handover: { _id: new Types.ObjectId(), status: 'accepted' },
      autoApproved: true,
    });
    const actor = {
      _id: new Types.ObjectId().toHexString(),
      rolePermissions: [
        PERMISSIONS.HANDOVERS_RAISE,
        PERMISSIONS.HANDOVERS_CONFIRM_FROM,
        PERMISSIONS.PROJECTS_ADVANCE_STAGE,
      ],
    };
    const dto = {
      fromDepartmentId: fromStageId.toHexString(),
      toDepartmentId: toStageId.toHexString(),
      proofFileIds: [new Types.ObjectId().toHexString()],
      clientRequestId: requestId,
    };

    await service.raiseMobileHandover(projectId, dto, actor);
    await service.raiseMobileHandover(projectId, dto, actor);

    expect(project.currentStage?.toString()).toBe(toStageId.toHexString());
    expect(project.stageHistory).toHaveLength(2);
    expect(project.save).toHaveBeenCalledTimes(1);
    expect(handovers.createDraft).not.toHaveBeenCalled();
  });

  it('keeps an employee mobile handover pending without advancing the project', async () => {
    handovers.raiseFromMobile.mockResolvedValue({
      handover: { _id: new Types.ObjectId(), status: 'draft' },
      autoApproved: false,
    });

    await service.raiseMobileHandover(
      projectId,
      {
        fromDepartmentId: fromStageId.toHexString(),
        toDepartmentId: toStageId.toHexString(),
        proofFileIds: [new Types.ObjectId().toHexString()],
      },
      { _id: new Types.ObjectId().toHexString(), rolePermissions: [PERMISSIONS.HANDOVERS_RAISE] },
    );

    expect(project.currentStage?.toString()).toBe(fromStageId.toHexString());
    expect(project.save).not.toHaveBeenCalled();
  });

  it('advances the project when an authorized admin approves an employee request', async () => {
    handovers.approveFromMobile.mockResolvedValue({
      fromDepartment: fromStageId,
      toDepartment: toStageId,
    });

    await service.approveMobileHandover(
      projectId,
      new Types.ObjectId().toHexString(),
      {
        _id: new Types.ObjectId().toHexString(),
        rolePermissions: [
          PERMISSIONS.HANDOVERS_CONFIRM_FROM,
          PERMISSIONS.PROJECTS_ADVANCE_STAGE,
        ],
      },
    );

    expect(project.currentStage?.toString()).toBe(toStageId.toHexString());
    expect(project.save).toHaveBeenCalledTimes(1);
    expect(handovers.createDraft).not.toHaveBeenCalled();
  });
});
