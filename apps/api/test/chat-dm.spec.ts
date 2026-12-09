import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { ChatGroupsService } from '../src/modules/chat-groups/chat-groups.service';

const me = new Types.ObjectId().toHexString();
const other = new Types.ObjectId().toHexString();

function setup(userExists: boolean) {
  const groupModel = {
    findOne: jest.fn().mockReturnValue({ populate: jest.fn().mockResolvedValue(null) }),
    create: jest.fn().mockResolvedValue({ populate: jest.fn().mockResolvedValue(undefined) }),
  };
  const userModel = { exists: jest.fn().mockResolvedValue(userExists ? { _id: other } : null) };
  const service = new ChatGroupsService(groupModel as never, {} as never, {} as never, userModel as never);
  return { service, groupModel, userModel };
}

describe('ChatGroupsService.openDirectMessage', () => {
  it('creates the DM when the target is an active user', async () => {
    const { service, groupModel, userModel } = setup(true);
    await service.openDirectMessage(me, other);
    expect(userModel.exists).toHaveBeenCalledWith({ _id: other, isActive: true });
    expect(groupModel.create).toHaveBeenCalledTimes(1);
  });

  it('404s for a user that does not exist or is deactivated, creating nothing', async () => {
    const { service, groupModel } = setup(false);
    await expect(service.openDirectMessage(me, other)).rejects.toBeInstanceOf(NotFoundException);
    expect(groupModel.create).not.toHaveBeenCalled();
  });

  it('400s for a malformed id without touching the database', async () => {
    const { service, groupModel, userModel } = setup(true);
    await expect(service.openDirectMessage(me, 'not-an-id')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(userModel.exists).not.toHaveBeenCalled();
    expect(groupModel.create).not.toHaveBeenCalled();
  });

  it('400s when messaging yourself', async () => {
    const { service, groupModel } = setup(true);
    await expect(service.openDirectMessage(me, me)).rejects.toBeInstanceOf(BadRequestException);
    expect(groupModel.create).not.toHaveBeenCalled();
  });
});
