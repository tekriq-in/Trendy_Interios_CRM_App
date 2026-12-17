import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { HandoversService } from '../src/modules/handovers/handovers.service';
import { ActivityLogService } from '../src/modules/activity-log/activity-log.service';
import { PERMISSIONS } from '@ti/shared';
import { ForbiddenException } from '@nestjs/common';
import { ProjectAccessService } from '../src/common/access/project-access.service';
import { ProjectsService } from '../src/modules/projects/projects.service';

const mockHandoverModel = {
  find: jest.fn(),
  findOne: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  aggregate: jest.fn(),
};

const allowAllAccess = {
  assertAccess: jest.fn().mockResolvedValue(undefined),
  visibleProjectIds: jest.fn().mockResolvedValue(null),
};

const mockActivityLog = { record: jest.fn() };
const mockEventEmitter = { emit: jest.fn() };
const mockProjectsService = {
  advanceStageFromHandover: jest.fn(),
  assertHandoverTaskCompletion: jest.fn().mockResolvedValue(undefined),
};

describe('Handover Rules', () => {
  let service: HandoversService;
  const actorId = new Types.ObjectId().toHexString();

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HandoversService,
        { provide: getModelToken('Handover'), useValue: mockHandoverModel },
        { provide: ActivityLogService, useValue: mockActivityLog },
        { provide: EventEmitter2, useValue: mockEventEmitter },
        { provide: ProjectAccessService, useValue: allowAllAccess },
        { provide: ProjectsService, useValue: mockProjectsService },
      ],
    }).compile();

    service = module.get<HandoversService>(HandoversService);
    jest.clearAllMocks();
  });

  it('throws BadRequestException when proofFileIds is empty', async () => {
    const actor = {
      _id: actorId,
      rolePermissions: [PERMISSIONS.HANDOVERS_RAISE],
    };

    await expect(
      service.raise(
        {
          projectId: new Types.ObjectId().toHexString(),
          fromDepartmentId: new Types.ObjectId().toHexString(),
          toDepartmentId: new Types.ObjectId().toHexString(),
          proofFileIds: [],
        },
        actor,
      ),
    ).rejects.toThrow('handover.proof_required');
  });

  it('lists only handovers for projects assigned to the employee', async () => {
    const projectId = new Types.ObjectId();
    // ProjectAccessService answers which projects this employee is assigned to.
    allowAllAccess.visibleProjectIds.mockResolvedValueOnce([projectId]);
    mockHandoverModel.aggregate.mockResolvedValue([]);

    await service.findAll({ _id: actorId, rolePermissions: [] });

    expect(allowAllAccess.visibleProjectIds).toHaveBeenCalledWith({ _id: actorId, rolePermissions: [] });
    const [firstStage] = mockHandoverModel.aggregate.mock.calls[0][0];
    const [scopedProjectId] = firstStage.$match.project.$in;
    expect(String(scopedProjectId)).toBe(String(projectId));
  });

  it('hides legacy admin-created auto-draft handovers without proof files', async () => {
    mockHandoverModel.aggregate.mockResolvedValue([]);

    await service.findAll({
      _id: actorId,
      rolePermissions: [PERMISSIONS.PROJECTS_READ_ALL],
    });

    const pipeline = mockHandoverModel.aggregate.mock.calls[0][0];
    const legacyDraftFilter = pipeline.find((stage: { $match?: { $nor?: unknown[] } }) => stage.$match?.$nor);
    expect(legacyDraftFilter?.$match?.$nor).toEqual([
      {
        status: 'draft',
        proofFiles: { $size: 0 },
        'raisedBy.roleName': { $in: ['MD', 'GM'] },
      },
    ]);
  });

  it('throws BadRequestException when proofFileIds is missing', async () => {
    const actor = {
      _id: actorId,
      rolePermissions: [PERMISSIONS.HANDOVERS_RAISE],
    };

    await expect(
      service.raise(
        {
          projectId: new Types.ObjectId().toHexString(),
          fromDepartmentId: new Types.ObjectId().toHexString(),
          toDepartmentId: new Types.ObjectId().toHexString(),
          proofFileIds: undefined as unknown as string[],
        },
        actor,
      ),
    ).rejects.toThrow('handover.proof_required');
  });

  it('creates handover successfully with proof files', async () => {
    const proofFileId = new Types.ObjectId().toHexString();
    const projectId = new Types.ObjectId().toHexString();
    const fromDeptId = new Types.ObjectId().toHexString();
    const toDeptId = new Types.ObjectId().toHexString();

    const createdHandover = {
      _id: new Types.ObjectId(),
      status: 'draft',
      proofFiles: [new Types.ObjectId(proofFileId)],
    };

    mockHandoverModel.create.mockResolvedValue(createdHandover);

    const actor = {
      _id: actorId,
      roleName: 'Employee',
      rolePermissions: [PERMISSIONS.HANDOVERS_RAISE],
    };

    const result = await service.raise(
      { projectId, fromDepartmentId: fromDeptId, toDepartmentId: toDeptId, proofFileIds: [proofFileId] },
      actor,
    );

    expect(mockHandoverModel.create).toHaveBeenCalled();
    expect(mockHandoverModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ stageAdvanceRequest: true }),
    );
    expect(result.status).toBe('draft');
  });

  it('marks Employee and Department Head mobile requests for the Request to Advance pipeline', async () => {
    const projectId = new Types.ObjectId().toHexString();
    const fromDepartmentId = new Types.ObjectId().toHexString();
    const toDepartmentId = new Types.ObjectId().toHexString();
    const proofFileId = new Types.ObjectId().toHexString();
    const created = { _id: new Types.ObjectId(), status: 'draft' };
    mockHandoverModel.create.mockResolvedValue(created);

    for (const roleName of ['Employee', 'Department Head']) {
      await service.raiseFromMobile(
        { projectId, fromDepartmentId, toDepartmentId, proofFileIds: [proofFileId] },
        { _id: actorId, roleName, rolePermissions: [PERMISSIONS.HANDOVERS_RAISE] },
      );
    }

    expect(mockHandoverModel.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ stageAdvanceRequest: true }),
    );
    expect(mockHandoverModel.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ stageAdvanceRequest: true }),
    );
  });

  it('records an admin stage advance as completed without a confirmation step', async () => {
    const projectId = new Types.ObjectId().toHexString();
    const fromDepartmentId = new Types.ObjectId().toHexString();
    const toDepartmentId = new Types.ObjectId().toHexString();
    const adminId = new Types.ObjectId().toHexString();
    mockHandoverModel.create.mockResolvedValue({ _id: new Types.ObjectId(), status: 'accepted' });

    await service.recordDirectStageAdvance({
      projectId,
      fromDepartmentId,
      toDepartmentId,
      actorId: adminId,
    });

    expect(mockHandoverModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        project: new Types.ObjectId(projectId),
        fromDepartment: new Types.ObjectId(fromDepartmentId),
        toDepartment: new Types.ObjectId(toDepartmentId),
        raisedBy: new Types.ObjectId(adminId),
        confirmedBy: new Types.ObjectId(adminId),
        acceptedBy: new Types.ObjectId(adminId),
        status: 'accepted',
        directStageAdvance: true,
      }),
    );
  });

  it('throws ForbiddenException when actor lacks handovers:raise', async () => {
    const actor = { _id: actorId, rolePermissions: [] };

    await expect(
      service.raise(
        {
          projectId: new Types.ObjectId().toHexString(),
          fromDepartmentId: new Types.ObjectId().toHexString(),
          toDepartmentId: new Types.ObjectId().toHexString(),
          proofFileIds: [new Types.ObjectId().toHexString()],
        },
        actor,
      ),
    ).rejects.toThrow('auth.insufficient_permissions');
  });

  it('forbids HR from creating handovers even when the permission is present', async () => {
    const actor = { _id: actorId, roleName: 'HR', rolePermissions: [PERMISSIONS.HANDOVERS_RAISE] };
    const dto = {
      projectId: new Types.ObjectId().toHexString(),
      fromDepartmentId: new Types.ObjectId().toHexString(),
      toDepartmentId: new Types.ObjectId().toHexString(),
      proofFileIds: [new Types.ObjectId().toHexString()],
    };

    await expect(service.raise(dto, actor)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.raiseFromMobile(dto, actor)).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockHandoverModel.create).not.toHaveBeenCalled();
  });

  it('keeps separately authorized HR stage-advance requests available', async () => {
    mockHandoverModel.create.mockResolvedValue({ _id: new Types.ObjectId() });
    await expect(service.createStageAdvanceRequest({
      projectId: new Types.ObjectId().toHexString(),
      fromDepartmentId: new Types.ObjectId().toHexString(),
      toDepartmentId: new Types.ObjectId().toHexString(),
      actor: {
        _id: actorId,
        roleName: 'HR',
        rolePermissions: [PERMISSIONS.PROJECTS_ADVANCE_STAGE, PERMISSIONS.HANDOVERS_RAISE],
      },
    })).resolves.toBeDefined();
  });

  it('throws BadRequestException when confirming non-draft handover', async () => {
    const handoverId = new Types.ObjectId().toHexString();
    mockHandoverModel.findById.mockResolvedValue({
      _id: handoverId,
      status: 'confirmed',
      save: jest.fn(),
    });
    const actor = { _id: actorId, rolePermissions: [PERMISSIONS.HANDOVERS_CONFIRM_FROM] };
    await expect(service.confirm(handoverId, actor)).rejects.toThrow(
      'handover.invalid_transition',
    );
  });

  it('advances the project and completes the request when MD/GM confirms a stage request', async () => {
    const handoverId = new Types.ObjectId().toHexString();
    const projectId = new Types.ObjectId();
    const fromDepartment = new Types.ObjectId();
    const toDepartment = new Types.ObjectId();
    const handover = {
      project: projectId,
      fromDepartment,
      toDepartment,
      raisedBy: new Types.ObjectId(),
      stageAdvanceRequest: true,
      status: 'draft',
      save: jest.fn().mockResolvedValue(undefined),
    };
    mockHandoverModel.findById.mockResolvedValue(handover);

    await service.confirm(handoverId, {
      _id: actorId,
      rolePermissions: [
        PERMISSIONS.HANDOVERS_CONFIRM_FROM,
        PERMISSIONS.PROJECTS_ADVANCE_STAGE,
        PERMISSIONS.PROJECTS_READ_ALL,
      ],
    });

    expect(mockProjectsService.advanceStageFromHandover).toHaveBeenCalledWith(
      String(projectId),
      String(fromDepartment),
      String(toDepartment),
      expect.objectContaining({ _id: actorId }),
    );
    expect(handover.status).toBe('accepted');
    expect(handover.save).toHaveBeenCalledTimes(1);
  });

  it('throws BadRequestException when rejecting without a reason', async () => {
    const handoverId = new Types.ObjectId().toHexString();
    mockHandoverModel.findById.mockResolvedValue({
      _id: handoverId,
      status: 'confirmed',
      save: jest.fn(),
    });

    const actor = { _id: actorId, rolePermissions: [PERMISSIONS.HANDOVERS_ACCEPT_TO] };
    await expect(service.reject(handoverId, '', actor)).rejects.toThrow(
      'handover.reason_required',
    );
  });
});
