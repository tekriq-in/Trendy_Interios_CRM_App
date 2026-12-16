import { ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { ProjectsService } from '../src/modules/projects/projects.service';

function makeService(taskExists: unknown = null) {
  const projectId = new Types.ObjectId();
  const chatGroupModel = {
    find: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          { channel: `project:${projectId}`, isAutoCreated: true },
        ]),
      }),
    }),
    deleteMany: jest.fn().mockResolvedValue({ deletedCount: 1 }),
  };
  const messageModel = { exists: jest.fn().mockResolvedValue(null) };
  const relatedModel = { exists: jest.fn().mockResolvedValue(null) };
  const projectModel = {
    db: {
      model: jest.fn((name: string) => name === 'ChatGroup' ? chatGroupModel : name === 'Message' ? messageModel : relatedModel),
      models: {},
    },
    findById: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue({ _id: projectId }) }),
    }),
    findByIdAndDelete: jest.fn().mockResolvedValue({ _id: projectId, title: 'Kitchen renovation' }),
  };
  const taskModel = { exists: jest.fn().mockResolvedValue(taskExists) };
  const userModel = { updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }) };
  const activityLog = { record: jest.fn().mockResolvedValue(undefined) };
  const access = { assertAccess: jest.fn().mockResolvedValue(undefined) };
  const service = new ProjectsService(
    projectModel as never,
    taskModel as never,
    userModel as never,
    {} as never,
    activityLog as never,
    { emit: jest.fn() } as never,
    {} as never,
    {} as never,
    access as never,
  );

  return { service, projectId, projectModel, taskModel, chatGroupModel, userModel, activityLog, access };
}

describe('safe project deletion', () => {
  it('deletes an empty project, its empty generated chat group, and legacy assignment references', async () => {
    const ctx = makeService();
    const actor = { _id: new Types.ObjectId().toHexString(), rolePermissions: [] as string[] };

    await expect(ctx.service.deleteProject(String(ctx.projectId), actor)).resolves.toEqual({ success: true });

    expect(ctx.access.assertAccess).toHaveBeenCalledWith(String(ctx.projectId), actor);
    expect(ctx.chatGroupModel.deleteMany).toHaveBeenCalledWith({ projectRef: ctx.projectId, isAutoCreated: true });
    expect(ctx.userModel.updateMany).toHaveBeenCalledWith(
      { assignedProjects: ctx.projectId },
      { $pull: { assignedProjects: ctx.projectId } },
    );
    expect(ctx.projectModel.findByIdAndDelete).toHaveBeenCalledWith(ctx.projectId);
    expect(ctx.activityLog.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'project.deleted' }));
  });

  it('refuses to delete a project that has tasks and keeps all related data', async () => {
    const ctx = makeService({ _id: new Types.ObjectId() });
    const actor = { _id: new Types.ObjectId().toHexString(), rolePermissions: [] as string[] };

    await expect(ctx.service.deleteProject(String(ctx.projectId), actor)).rejects.toBeInstanceOf(ConflictException);

    expect(ctx.projectModel.findByIdAndDelete).not.toHaveBeenCalled();
    expect(ctx.chatGroupModel.deleteMany).not.toHaveBeenCalled();
    expect(ctx.userModel.updateMany).not.toHaveBeenCalled();
  });
});
