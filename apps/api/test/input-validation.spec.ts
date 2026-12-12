import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { SYSTEM_PERMISSIONS } from '@ti/shared';
import { parseRoleInput } from '../src/modules/roles/roles.service';
import { ShadeCardService } from '../src/modules/shade-card/shade-card.service';
import { ChatGroupsService } from '../src/modules/chat-groups/chat-groups.service';
import { DocumentsController } from '../src/modules/documents/documents.controller';

const oid = () => new Types.ObjectId().toHexString();

describe('parseRoleInput (roles create/update body)', () => {
  it('keeps only name and permissions, dropping fields such as isSystem', () => {
    const out = parseRoleInput(
      { name: ' Site Lead ', permissions: ['tasks:edit'], isSystem: false, createdBy: 'x' } as never,
      { requireAll: true },
    );
    expect(out).toEqual({ name: 'Site Lead', permissions: ['tasks:edit'] });
  });

  it('strips system-only permission slugs', () => {
    const slug = Object.values(SYSTEM_PERMISSIONS)[0];
    const out = parseRoleInput({ name: 'R', permissions: [slug, 'tasks:edit'] }, { requireAll: true });
    expect(out.permissions).toEqual(['tasks:edit']);
  });

  it.each([
    ['missing permissions on create', { name: 'R' }],
    ['permissions not an array', { name: 'R', permissions: 'tasks:edit' }],
    ['permissions with a non-string', { name: 'R', permissions: [1] }],
    ['blank name', { name: '   ', permissions: [] }],
    ['non-string name', { name: { a: 1 }, permissions: [] }],
    ['over-long name', { name: 'x'.repeat(101), permissions: [] }],
  ])('rejects %s', (_label, body) => {
    expect(() => parseRoleInput(body as never, { requireAll: true })).toThrow(BadRequestException);
  });

  it('allows a partial update but still validates what is present', () => {
    expect(parseRoleInput({ name: 'New' }, { requireAll: false })).toEqual({ name: 'New' });
    expect(parseRoleInput({}, { requireAll: false })).toEqual({});
    expect(() => parseRoleInput({ permissions: 5 }, { requireAll: false })).toThrow(
      BadRequestException,
    );
  });
});

describe('ShadeCardService.reorder', () => {
  function make() {
    const model = {
      updateOne: jest.fn().mockResolvedValue({}),
      find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }) }),
    };
    const access = { assertAccess: jest.fn().mockResolvedValue(undefined) };
    const service = new ShadeCardService(
      model as never, {} as never, {} as never, {} as never, {} as never, {} as never, access as never, {} as never, {} as never,
    );
    return { service, model };
  }
  const actor = { _id: new Types.ObjectId().toHexString(), rolePermissions: [] as string[] };

  it('scopes every update to the project in the URL (no cross-project renumbering)', async () => {
    const { service, model } = make();
    const projectId = oid();
    const [a, b] = [oid(), oid()];
    await service.reorder(projectId, [a, b], actor);
    expect(model.updateOne).toHaveBeenCalledTimes(2);
    expect(model.updateOne).toHaveBeenNthCalledWith(
      1,
      { _id: a, project: new Types.ObjectId(projectId) },
      { slNo: 1 },
    );
    expect(model.updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: b, project: new Types.ObjectId(projectId) },
      { slNo: 2 },
    );
  });

  it.each([
    ['missing', undefined],
    ['not an array', 'abc'],
    ['bad element', ['not-an-id']],
    ['non-string element', [{ $ne: null }]],
  ])('rejects orderedIds that are %s, updating nothing', async (_label, ids) => {
    const { service, model } = make();
    await expect(service.reorder(oid(), ids as never, actor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(model.updateOne).not.toHaveBeenCalled();
  });
});

describe('ChatGroupsService.create input', () => {
  const service = new ChatGroupsService(
    { create: jest.fn() } as never, {} as never, {} as never, {} as never,
  );

  it.each([
    ['missing memberIds is fine (creator only) but a blank name is not', { name: '  ', memberIds: [] }],
    ['memberIds not an array', { name: 'G', memberIds: 'abc' }],
    ['memberIds with a bad id', { name: 'G', memberIds: ['nope'] }],
    ['missing name', { memberIds: [] }],
  ])('rejects: %s', async (_label, dto) => {
    await expect(service.create(dto as never, oid())).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('DocumentsController.upload', () => {
  it('returns 400 when no file part was sent (was a TypeError -> 500)', () => {
    const controller = new DocumentsController({ upload: jest.fn() } as never);
    expect(() =>
      controller.upload(undefined as never, {}, { _id: oid(), rolePermissions: [] }),
    ).toThrow(
      BadRequestException,
    );
  });
});
