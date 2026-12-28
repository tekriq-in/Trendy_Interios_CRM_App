import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { EventEmitterModule, OnEvent } from '@nestjs/event-emitter';
import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { PERMISSIONS } from '@ti/shared';
import { ApprovalsService } from '../src/modules/approvals/approvals.service';
import { ProjectsService } from '../src/modules/projects/projects.service';

const actor = { _id: new Types.ObjectId().toHexString(), rolePermissions: [PERMISSIONS.APPROVALS_DECIDE] };

/** One stored approval, with just enough of the model to apply the updates. */
function setup(kind = 'client_update') {
  const stored: Record<string, any> = { status: 'pending', pendingSideEffects: [] };
  const doc = () => ({
    _id: 'a1',
    kind,
    ...stored,
    project: 'p1' as unknown,
    metadata: { nextStageId: 's2' },
    async populate() {
      this.project = { title: 'T', client: { phone: '+91', name: 'N', whatsappOptIn: true } };
    },
  });
  const approvals = {
    findOneAndUpdate: jest.fn(async (_f, update) => {
      if (stored.status !== 'pending') return null;
      Object.assign(stored, update);
      return doc();
    }),
    findById: jest.fn(async () => doc()),
    exists: jest.fn(async () => true),
    updateOne: jest.fn(async (filter, update) => {
      if (filter.whatsappScheduled && stored.whatsappScheduled) return { modifiedCount: 0 };
      if (update.$set) Object.assign(stored, update.$set);
      if (update.$pull) {
        stored.pendingSideEffects = stored.pendingSideEffects.filter(
          (s: string) => s !== update.$pull.pendingSideEffects,
        );
      }
      return { modifiedCount: 1 };
    }),
  };
  const projects = { updateOne: jest.fn().mockResolvedValue({}) };
  const log = { record: jest.fn().mockResolvedValue(undefined) };
  const whatsapp = { sendTemplate: jest.fn().mockResolvedValue('wamid-1') };
  const events = { emit: jest.fn(), emitAsync: jest.fn().mockResolvedValue([]) };
  const service = new ApprovalsService(
    approvals as never, projects as never, log as never, whatsapp as never,
    {} as never, events as never, {} as never,
  );
  return { service, stored, projects, log, whatsapp, events };
}

describe('approval side effects', () => {
  it('leaves nothing pending when everything works, and completing again does nothing', async () => {
    const { service, stored, whatsapp } = setup();
    await service.approve('a1', {}, actor);
    expect(stored.pendingSideEffects).toEqual([]);
    await service.complete('a1', actor);
    expect(whatsapp.sendTemplate).toHaveBeenCalledTimes(1);
  });

  it('one failure does not block the others, is recorded, and only it is retried', async () => {
    const { service, stored, projects, log, whatsapp } = setup();
    log.record.mockRejectedValueOnce(new Error('db'));

    const result = await service.approve('a1', {}, actor);
    expect(result.pendingSideEffects).toEqual(['activity_log']);
    expect(whatsapp.sendTemplate).toHaveBeenCalledTimes(1);
    expect(projects.updateOne).toHaveBeenCalledTimes(1);
    expect(log.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'approval.side_effect_failed' }));

    await service.complete('a1', actor);
    expect(stored.pendingSideEffects).toEqual([]);
    expect(whatsapp.sendTemplate).toHaveBeenCalledTimes(1);
    expect(projects.updateOne).toHaveBeenCalledTimes(1);
  });

  it('retries a message the provider refused, and sends it once', async () => {
    const { service, stored, whatsapp } = setup();
    whatsapp.sendTemplate.mockResolvedValueOnce('');
    await service.approve('a1', {}, actor);
    expect(stored).toMatchObject({ pendingSideEffects: ['client_message'], whatsappScheduled: false });

    await service.complete('a1', actor);
    await service.complete('a1', actor);
    expect(stored.pendingSideEffects).toEqual([]);
    expect(whatsapp.sendTemplate).toHaveBeenCalledTimes(2);
  });

  it('never resends when delivery is unknown, and keeps it visible', async () => {
    const { service, stored, whatsapp } = setup();
    whatsapp.sendTemplate.mockRejectedValueOnce(new Error('timeout'));
    await service.approve('a1', {}, actor);
    await service.complete('a1', actor);
    expect(whatsapp.sendTemplate).toHaveBeenCalledTimes(1);
    expect(stored.pendingSideEffects).toEqual(['client_message']);
  });

  it('retries a failed stage advance', async () => {
    const { service, stored, events, whatsapp } = setup('stage_advance');
    events.emitAsync.mockRejectedValueOnce(new Error('save failed'));
    await service.approve('a1', {}, actor);
    expect(stored.pendingSideEffects).toEqual(['stage_advance']);
    await service.complete('a1', actor);
    expect(stored.pendingSideEffects).toEqual([]);
    expect(whatsapp.sendTemplate).not.toHaveBeenCalled();
  });

  it.each(['pending', 'rejected'])('complete() cannot get a %s approval past the gate', async (status) => {
    const { service, stored, whatsapp } = setup();
    Object.assign(stored, { status, pendingSideEffects: ['client_message'] });
    await expect(service.complete('a1', actor)).rejects.toThrow('approval.not_approved');
    expect(whatsapp.sendTemplate).not.toHaveBeenCalled();
  });

  it('complete() requires approvals:decide', async () => {
    const { service } = setup();
    await expect(service.complete('a1', { _id: actor._id, rolePermissions: [] })).rejects.toThrow(
      'auth.insufficient_permissions',
    );
  });
});

describe('stage_advance.approved listener', () => {
  it('lets the emitter see a failure (it is not swallowed)', async () => {
    @Injectable()
    class Failing {
      @OnEvent('stage_advance.approved', { suppressErrors: false })
      async handle() {
        throw new Error('boom');
      }
    }
    const module = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [Failing],
    }).compile();
    await module.init();
    await expect(module.get(EventEmitter2).emitAsync('stage_advance.approved', {})).rejects.toThrow('boom');
    await module.close();
  });

  const run = (project: Record<string, unknown>) =>
    ProjectsService.prototype.onStageAdvanceApproved.call(
      { projectModel: { findById: async () => project } } as never,
      { projectId: 'p1', nextStageId: 's2', approvedBy: 'u', approvedAt: new Date() },
    );

  it('does nothing when the project is already on that stage', async () => {
    await expect(run({ currentStage: 's2', status: 'blocked', stageHistory: [] })).resolves.toBeUndefined();
  });

  it('reports a project that cannot be advanced', async () => {
    await expect(run({ currentStage: 's1', status: 'on_hold', stageHistory: [] })).rejects.toThrow(
      'project is not active',
    );
  });
});
