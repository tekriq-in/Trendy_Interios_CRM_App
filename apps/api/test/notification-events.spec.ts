import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { NotificationEventsService } from '../src/modules/notifications/notification-events.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { User } from '../src/modules/users/schemas/user.schema';
import { PERMISSIONS } from '@ti/shared';

const mockUserQuery = {
  populate: jest.fn(),
  lean: jest.fn(),
};

const mockUserModel = {
  find: jest.fn(),
};

const mockNotifications = {
  sendToMany: jest.fn(),
};

describe('NotificationEventsService', () => {
  let service: NotificationEventsService;

  beforeEach(async () => {
    mockUserQuery.populate.mockReturnValue(mockUserQuery);
    mockUserModel.find.mockReturnValue(mockUserQuery);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationEventsService,
        { provide: getModelToken(User.name), useValue: mockUserModel },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    service = module.get<NotificationEventsService>(NotificationEventsService);
    jest.clearAllMocks();
  });

  it('does not send a confirmation request notification to its initiator', async () => {
    const creatorId = new Types.ObjectId();
    mockUserQuery.lean.mockResolvedValue([
      {
        _id: creatorId,
        fcmToken: 'creator-token',
        role: { permissions: [PERMISSIONS.HANDOVERS_ACCEPT_TO] },
      },
      {
        _id: new Types.ObjectId(),
        fcmToken: 'reviewer-token',
        role: { permissions: [PERMISSIONS.HANDOVERS_ACCEPT_TO] },
      },
    ]);

    await service.onHandoverStatusChanged({
      handoverId: new Types.ObjectId().toHexString(),
      projectId: new Types.ObjectId().toHexString(),
      status: 'confirmed',
      raisedById: creatorId.toHexString(),
    });

    expect(mockNotifications.sendToMany).toHaveBeenCalledWith(
      ['reviewer-token'],
      'Handover Confirmed',
      'A handover is ready for your acceptance.',
      expect.objectContaining({ type: 'handover' }),
    );
  });

  it('still sends outcome notifications to the initiator', async () => {
    mockUserQuery.lean.mockResolvedValue([
      {
        _id: new Types.ObjectId(),
        fcmToken: 'creator-token',
        role: { permissions: [PERMISSIONS.HANDOVERS_ACCEPT_TO] },
      },
    ]);

    await service.onHandoverStatusChanged({
      handoverId: new Types.ObjectId().toHexString(),
      projectId: new Types.ObjectId().toHexString(),
      status: 'accepted',
    });

    expect(mockNotifications.sendToMany).toHaveBeenCalledWith(
      ['creator-token'],
      'Handover Accepted ✓',
      'The handover was accepted — stage advancing.',
      expect.objectContaining({ type: 'handover' }),
    );
  });

  it('sends employee handover requests only to authorized admins other than the initiator', async () => {
    const employeeId = new Types.ObjectId();
    mockUserQuery.lean.mockResolvedValue([
      {
        _id: employeeId,
        fcmToken: 'employee-token',
        role: { permissions: [PERMISSIONS.HANDOVERS_CONFIRM_FROM] },
      },
      {
        _id: new Types.ObjectId(),
        fcmToken: 'admin-token',
        role: { permissions: [PERMISSIONS.HANDOVERS_CONFIRM_FROM] },
      },
      {
        _id: new Types.ObjectId(),
        fcmToken: 'other-token',
        role: { permissions: [PERMISSIONS.HANDOVERS_ACCEPT_TO] },
      },
    ]);

    await service.onHandoverRaised({
      handoverId: new Types.ObjectId().toHexString(),
      projectId: new Types.ObjectId().toHexString(),
      raisedById: employeeId.toHexString(),
    });

    expect(mockNotifications.sendToMany).toHaveBeenCalledWith(
      ['admin-token'],
      'Handover Approval Needed',
      'A new handover is waiting for Admin approval.',
      expect.objectContaining({ type: 'handover' }),
    );
  });

  it('suppresses push notifications for automatically approved handovers', async () => {
    await service.onHandoverStatusChanged({
      handoverId: new Types.ObjectId().toHexString(),
      projectId: new Types.ObjectId().toHexString(),
      status: 'accepted',
      suppressNotification: true,
    });

    expect(mockUserModel.find).not.toHaveBeenCalled();
    expect(mockNotifications.sendToMany).not.toHaveBeenCalled();
  });
});
