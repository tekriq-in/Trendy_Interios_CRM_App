import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { SlaService } from '../src/modules/sla/sla.service';
import { ActivityLogService } from '../src/modules/activity-log/activity-log.service';

const mockSlaModel = {
  find: jest.fn(),
};

const mockProjectModel = {
  find: jest.fn(),
};

describe('SlaService', () => {
  let service: SlaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SlaService,
        { provide: getModelToken('SlaSettings'), useValue: mockSlaModel },
        { provide: getModelToken('Project'), useValue: mockProjectModel },
        { provide: getModelToken('Department'), useValue: {} },
        { provide: ActivityLogService, useValue: { record: jest.fn() } },
      ],
    }).compile();

    service = module.get<SlaService>(SlaService);
    jest.clearAllMocks();
  });

  it('has no scheduled job, so nothing escalates by itself', () => {
    const methods = Object.getOwnPropertyNames(SlaService.prototype);
    const scheduled = methods.filter((name) =>
      Reflect.getMetadataKeys(SlaService.prototype[name as keyof SlaService]).some((key) =>
        String(key).startsWith('SCHEDULE'),
      ),
    );
    expect(scheduled).toEqual([]);
  });

  it('still reports an overdue stage as breached', async () => {
    mockSlaModel.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });
    mockProjectModel.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        {
          _id: new Types.ObjectId(),
          title: 'Overdue',
          currentStage: { _id: new Types.ObjectId(), name: 'Design' },
          stageHistory: [{ enteredAt: new Date(Date.now() - 100 * 3_600_000) }],
        },
      ]),
    });

    await expect(service.getReport()).resolves.toEqual([
      expect.objectContaining({ breached: true, slaHours: 48 }),
    ]);
  });

  it('limits SLA report projects to those assigned to the employee', async () => {
    const employeeId = new Types.ObjectId();
    mockSlaModel.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });
    mockProjectModel.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });

    await service.getReport({ _id: String(employeeId), rolePermissions: [] });

    expect(mockProjectModel.find).toHaveBeenCalledWith({
      status: 'active',
      assignedTeam: employeeId,
    });
  });
});
