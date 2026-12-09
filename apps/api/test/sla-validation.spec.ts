jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { PERMISSIONS } from '@ti/shared';
import { SlaService } from '../src/modules/sla/sla.service';

const deptId = new Types.ObjectId().toHexString();
const actor = { _id: new Types.ObjectId().toHexString(), rolePermissions: [PERMISSIONS.SLA_EDIT] };

function setup(opts: { deptExists?: boolean; settings?: unknown[]; projects?: unknown[] } = {}) {
  const slaModel = {
    find: jest.fn().mockReturnValue({
      populate: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(opts.settings ?? []) }),
    }),
    findOneAndUpdate: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
  };
  const projectModel = {
    find: jest.fn().mockReturnValue({
      populate: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(opts.projects ?? []) }),
    }),
  };
  const departmentModel = {
    exists: jest.fn().mockResolvedValue(opts.deptExists === false ? null : { _id: deptId }),
    findByIdAndUpdate: jest.fn().mockResolvedValue({}),
  };
  const service = new SlaService(
    slaModel as never,
    projectModel as never,
    {} as never,
    departmentModel as never,
    { record: jest.fn() } as never,
    { emit: jest.fn() } as never,
  );
  return { service, slaModel, departmentModel };
}

describe('SlaService.update validation', () => {
  it.each([
    ['missing', undefined],
    ['NaN', NaN],
    ['zero', 0],
    ['negative', -5],
    ['over a year', 9000],
    ['a string', '48'],
  ])('rejects defaultHours that is %s, writing nothing', async (_name, hours) => {
    const { service, slaModel } = setup();
    await expect(service.update(deptId, hours as never, actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(slaModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects a malformed department id', async () => {
    const { service } = setup();
    await expect(service.update('not-an-id', 48, actor)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('404s for a department that does not exist instead of creating an orphan SLA row', async () => {
    const { service, slaModel } = setup({ deptExists: false });
    await expect(service.update(deptId, 48, actor)).rejects.toBeInstanceOf(NotFoundException);
    expect(slaModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('updates a real department', async () => {
    const { service, slaModel, departmentModel } = setup();
    await service.update(deptId, 72, actor);
    expect(slaModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(departmentModel.findByIdAndUpdate).toHaveBeenCalledWith(deptId, { defaultSlaHours: 72 });
  });
});

describe('SlaService.getReport with orphaned SLA settings', () => {
  it('ignores a setting whose department was deleted instead of crashing', async () => {
    const stageId = new Types.ObjectId();
    const { service } = setup({
      // populate('department') returns null for a deleted department
      settings: [{ department: null, defaultHours: 10 }, { department: { _id: stageId }, defaultHours: 24 }],
      projects: [
        {
          _id: new Types.ObjectId(),
          title: 'Villa',
          currentStage: { _id: stageId, name: 'Design' },
          stageHistory: [{ stage: stageId, enteredAt: new Date(Date.now() - 3_600_000) }],
        },
      ],
    });
    const rows = await service.getReport();
    expect(rows).toHaveLength(1);
    expect(rows[0].slaHours).toBe(24); // the valid setting still applies
  });
});
