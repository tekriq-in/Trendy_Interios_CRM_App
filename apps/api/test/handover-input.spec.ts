import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { assertValidRaiseInput } from '../src/modules/handovers/handovers.service';

const id = () => new Types.ObjectId().toHexString();
const valid = () => ({
  projectId: id(),
  fromDepartmentId: id(),
  toDepartmentId: id(),
  proofFileIds: [id()],
});

describe('assertValidRaiseInput', () => {
  it('accepts a well-formed request, with or without optional fields', () => {
    expect(() => assertValidRaiseInput(valid())).not.toThrow();
    expect(() =>
      assertValidRaiseInput({
        ...valid(),
        clientRequestId: '3f2b8c1e-4d5a-4b6c-9e7f-0a1b2c3d4e5f',
        notes: 'ok',
      }),
    ).not.toThrow();
  });

  it('leaves a missing proofFileIds to the handover.proof_required rule', () => {
    const { proofFileIds: _omit, ...rest } = valid();
    expect(() => assertValidRaiseInput(rest)).not.toThrow();
  });

  it.each([
    ['operator object (NoSQL injection attempt)', { $ne: null }],
    ['number', 12345678],
    ['array', ['abcdefgh']],
    ['too short', 'abc'],
    ['bad characters', 'abc def!! ghi'],
    ['too long', 'a'.repeat(65)],
  ])('rejects a clientRequestId that is a %s', (_name, value) => {
    expect(() => assertValidRaiseInput({ ...valid(), clientRequestId: value })).toThrow(
      BadRequestException,
    );
  });

  it.each([
    ['projectId', { projectId: 'nope' }],
    ['fromDepartmentId', { fromDepartmentId: 42 }],
    ['toDepartmentId', { toDepartmentId: undefined }],
    ['proofFileIds (string)', { proofFileIds: 'abc' }],
    ['proofFileIds (bad element)', { proofFileIds: ['not-an-id'] }],
    ['notes', { notes: { a: 1 } }],
  ])('rejects an invalid %s', (_name, patch) => {
    expect(() => assertValidRaiseInput({ ...valid(), ...patch } as never)).toThrow(
      BadRequestException,
    );
  });
});
