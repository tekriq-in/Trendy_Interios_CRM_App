import { NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { PERMISSIONS } from '@ti/shared';
import { ProjectsService } from '../src/modules/projects/projects.service';
import { DocumentsService } from '../src/modules/documents/documents.service';
import { ShadeCardService } from '../src/modules/shade-card/shade-card.service';
import { ApprovalsService } from '../src/modules/approvals/approvals.service';

/**
 * Regression tests for client isolation (CLAUDE.md rule 1). A route probe found an
 * Employee could read/modify project B while only assigned to project A through
 * these endpoints. Each test makes the access check DENY and proves the service
 * stops before reading, writing or uploading anything.
 */
const oid = () => new Types.ObjectId().toHexString();
const employee = { _id: oid(), rolePermissions: [PERMISSIONS.PROJECTS_ADVANCE_STAGE, PERMISSIONS.APPROVALS_REQUEST] };
const denyingAccess = () => ({
  assertAccess: jest.fn().mockRejectedValue(new NotFoundException('project.not_found')),
});
const allowingAccess = () => ({ assertAccess: jest.fn().mockResolvedValue(undefined) });

describe('ProjectsService', () => {
  function make(access: ReturnType<typeof denyingAccess>) {
    const projectModel = { findById: jest.fn() };
    const service = new ProjectsService(
      projectModel as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, access as never,
    );
    return { service, projectModel };
  }

  it('advanceStage refuses a project the user is not assigned to, before touching it', async () => {
    const access = denyingAccess();
    const { service, projectModel } = make(access);
    const projectId = oid();
    await expect(
      service.advanceStage(projectId, oid(), employee._id, employee.rolePermissions),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(access.assertAccess).toHaveBeenCalledWith(projectId, {
      _id: employee._id,
      rolePermissions: employee.rolePermissions,
    });
    expect(projectModel.findById).not.toHaveBeenCalled();
  });

  it('getProgress refuses a project the user is not assigned to', async () => {
    const { service, projectModel } = make(denyingAccess());
    await expect(service.getProgress(oid(), employee)).rejects.toBeInstanceOf(NotFoundException);
    expect(projectModel.findById).not.toHaveBeenCalled();
  });
});

describe('DocumentsService', () => {
  function make(access: ReturnType<typeof denyingAccess>, doc?: object) {
    const docModel = {
      create: jest.fn(),
      findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(doc ?? null) }),
    };
    const drive = { uploadFile: jest.fn() };
    const service = new DocumentsService(
      docModel as never, {} as never, drive as never, { record: jest.fn() } as never, access as never,
    );
    return { service, docModel, drive };
  }
  const file = { buffer: Buffer.from('x'), originalname: 'a.png', mimetype: 'image/png', size: 1 };

  it('upload to a project the user cannot see sends nothing to the drive and creates no record', async () => {
    const { service, docModel, drive } = make(denyingAccess());
    await expect(service.upload(file, { projectId: oid() }, employee)).rejects.toBeInstanceOf(NotFoundException);
    expect(drive.uploadFile).not.toHaveBeenCalled();
    expect(docModel.create).not.toHaveBeenCalled();
  });

  it('upload with no projectId (general document) needs no project check', async () => {
    const access = allowingAccess();
    const { service, drive } = make(access as never);
    drive.uploadFile.mockResolvedValue({ fileId: 'f', webViewLink: 'l', mimeType: 'image/png', fileName: 'a.png', fileSize: 1 });
    await service.upload(file, {}, employee).catch(() => undefined);
    expect(access.assertAccess).not.toHaveBeenCalled();
  });

  it('findById of a document that belongs to another project is refused', async () => {
    const projectId = new Types.ObjectId();
    const access = denyingAccess();
    const { service } = make(access, { _id: oid(), project: projectId });
    await expect(service.findById(oid(), employee)).rejects.toBeInstanceOf(NotFoundException);
    expect(access.assertAccess).toHaveBeenCalledWith(String(projectId), employee);
  });

  it('findById of a document with no project is not blocked by a project check', async () => {
    const access = denyingAccess();
    const { service } = make(access, { _id: oid() });
    await expect(service.findById(oid(), employee)).resolves.toBeDefined();
    expect(access.assertAccess).not.toHaveBeenCalled();
  });
});

describe('ShadeCardService', () => {
  function make(access: ReturnType<typeof denyingAccess>, entryProject?: string) {
    const model = {
      find: jest.fn(),
      findById: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(entryProject ? { project: new Types.ObjectId(entryProject) } : null),
        }),
      }),
      findByIdAndUpdate: jest.fn(),
      findByIdAndDelete: jest.fn(),
      updateOne: jest.fn(),
      countDocuments: jest.fn(),
    };
    const drive = { uploadFile: jest.fn() };
    const whatsapp = { sendDocument: jest.fn() };
    const approvalModel = { create: jest.fn() };
    const service = new ShadeCardService(
      model as never, {} as never, approvalModel as never, {} as never, drive as never, whatsapp as never, access as never, {} as never, {} as never,
    );
    return { service, model, drive, whatsapp, approvalModel };
  }
  const dto = { area: 'x', units: ['u'], material: 'LAM', codeName: 'C-1' } as never;

  it('findByProject / create / reorder / sendApproval all stop at the access check', async () => {
    const { service, model, whatsapp, approvalModel } = make(denyingAccess());
    const pid = oid();
    await expect(service.findByProject(pid, employee)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.create(pid, dto, employee)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.reorder(pid, [oid()], employee)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.sendApproval(pid, employee)).rejects.toBeInstanceOf(NotFoundException);
    expect(model.find).not.toHaveBeenCalled();
    expect(model.updateOne).not.toHaveBeenCalled();
    expect(model.countDocuments).not.toHaveBeenCalled();
    expect(whatsapp.sendDocument).not.toHaveBeenCalled(); // nothing is sent to the client
    expect(approvalModel.create).not.toHaveBeenCalled();
  });

  it('update / remove of an entry on another project check that entry\'s project and write nothing', async () => {
    const pid = oid();
    const access = denyingAccess();
    const { service, model } = make(access, pid);
    await expect(service.update(oid(), { remarks: 'x' } as never, employee)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(oid(), employee)).rejects.toBeInstanceOf(NotFoundException);
    expect(access.assertAccess).toHaveBeenCalledWith(pid, employee);
    expect(model.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(model.findByIdAndDelete).not.toHaveBeenCalled();
  });

  it('update / remove of an entry that does not exist is a 404', async () => {
    const { service } = make(allowingAccess() as never, undefined);
    await expect(service.update(oid(), {} as never, employee)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove('not-an-id', employee)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('suggestions escapes regex metacharacters (no catastrophic-backtracking input)', async () => {
    const { service, model } = make(allowingAccess() as never);
    (model as unknown as { aggregate: jest.Mock }).aggregate = jest.fn().mockResolvedValue([]);
    await service.suggestions('(a+)+$', 'codeName');
    const match = (model as unknown as { aggregate: jest.Mock }).aggregate.mock.calls[0][0][0].$match.codeName as RegExp;
    expect(match.source).toBe('\\(a\\+\\)\\+\\$');
    expect(match.test('(a+)+$')).toBe(true);
  });
});

describe('ApprovalsService.request', () => {
  it('refuses to raise an approval for a project the user cannot see', async () => {
    const approvalModel = { create: jest.fn() };
    const access = denyingAccess();
    const service = new ApprovalsService(
      approvalModel as never, {} as never, { record: jest.fn() } as never, {} as never, {} as never,
      { emit: jest.fn() } as never, access as never,
    );
    const projectId = oid();
    await expect(
      service.request({ projectId, kind: 'client_update', generatedMessage: 'forged' }, employee),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(access.assertAccess).toHaveBeenCalledWith(projectId, employee);
    expect(approvalModel.create).not.toHaveBeenCalled();
  });
});

import { safeFileSegment } from '../src/modules/shade-card/shade-card.service';

describe('safeFileSegment (shade card PDF file name)', () => {
  it.each([
    ['Kumar 3BHK Full Interiors', 'Kumar_3BHK_Full_Interiors'],
    ['E2E Flow 19:35:10', 'E2E_Flow_19_35_10'],
    ['Phase 2 / Block A?', 'Phase_2_Block_A'],
    ['../../etc/passwd', 'etc_passwd'],
    ['', 'Project'],
    ['***', 'Project'],
  ])('%j -> %s', (input, expected) => {
    expect(safeFileSegment(input)).toBe(expected);
  });

  it('never contains path separators or colons, and is length-limited', () => {
    const out = safeFileSegment('a/b\c:d*e?f"g<h>i|j ' + 'x'.repeat(200));
    expect(out).not.toMatch(/[\/:*?"<>|\s]/);
    expect(out.length).toBeLessThanOrEqual(60);
  });
});

describe('ProjectsService.create default stage', () => {
  function make(firstDept: { _id: Types.ObjectId } | null) {
    const created: Record<string, unknown>[] = [];
    const deptModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(firstDept) }),
        }),
      }),
    };
    const projectModel = {
      db: { model: jest.fn().mockReturnValue(deptModel) },
      create: jest.fn().mockImplementation(async (doc: Record<string, unknown>) => {
        created.push(doc);
        return { _id: new Types.ObjectId(), ...doc };
      }),
    };
    const chat = { autoCreateForProject: jest.fn().mockResolvedValue(undefined) };
    const mockRoleModel = { findOne: jest.fn().mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }) }) };
    const service = new ProjectsService(
      projectModel as never, {} as never, {} as never, mockRoleModel as never, { record: jest.fn() } as never, { emit: jest.fn() } as never,
      chat as never, {} as never, { assertAccess: jest.fn() } as never,
    );
    return { service, created, deptModel };
  }

  it('starts a project in the first active department when no stage is given', async () => {
    const first = { _id: new Types.ObjectId() };
    const { service, created } = make(first);
    await service.create({ clientId: oid(), title: 'No stage given' } as never, oid());
    expect(String(created[0].currentStage)).toBe(String(first._id));
    expect(created[0].stageHistory).toHaveLength(1);
  });

  it('respects an explicit firstStageId and does not look one up', async () => {
    const { service, created, deptModel } = make({ _id: new Types.ObjectId() });
    const explicit = oid();
    await service.create({ clientId: oid(), title: 'Explicit', firstStageId: explicit } as never, oid());
    expect(String(created[0].currentStage)).toBe(explicit);
    expect(deptModel.findOne).not.toHaveBeenCalled();
  });

  it('still creates the project (without a stage) if there are no departments at all', async () => {
    const { service, created } = make(null);
    await service.create({ clientId: oid(), title: 'No departments' } as never, oid());
    expect(created[0].currentStage).toBeUndefined();
  });
});
