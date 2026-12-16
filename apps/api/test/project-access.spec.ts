import { Types } from 'mongoose';
import { PERMISSIONS } from '@ti/shared';
import { ProjectAccessService } from '../src/common/access/project-access.service';

describe('ProjectAccessService department head visibility', () => {
  const userId = new Types.ObjectId();
  const departmentId = new Types.ObjectId();
  const assigned = { assignedTeam: userId };
  const departmentHead = {
    _id: String(userId),
    roleName: 'Department Head',
    department: departmentId,
    rolePermissions: [PERMISSIONS.PROJECTS_READ_OWN],
  };

  it('uses OR visibility for the active department and individually assigned projects', () => {
    const service = new ProjectAccessService({} as never);

    expect(service.projectScopeFilter(departmentHead)).toEqual({
      $or: [
        { currentStage: departmentId },
        assigned,
      ],
    });
  });

  it('keeps Employee visibility limited to individually assigned projects', () => {
    const service = new ProjectAccessService({} as never);

    expect(service.projectScopeFilter({
      _id: String(userId),
      roleName: 'Employee',
      department: departmentId,
      rolePermissions: [PERMISSIONS.PROJECTS_READ_OWN],
    })).toEqual(assigned);
  });

  it('keeps read-all roles on their existing unrestricted project scope', () => {
    const service = new ProjectAccessService({} as never);

    expect(service.projectScopeFilter({
      _id: String(userId),
      roleName: 'GM',
      department: departmentId,
      rolePermissions: [PERMISSIONS.PROJECTS_READ_ALL],
    })).toEqual({});
  });

  it('falls back to assigned projects when a Department Head has no department', () => {
    const service = new ProjectAccessService({} as never);

    expect(service.projectScopeFilter({
      ...departmentHead,
      department: null,
    })).toEqual(assigned);
  });
});
