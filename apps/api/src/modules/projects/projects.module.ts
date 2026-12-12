import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { Project, ProjectSchema } from './schemas/project.schema';
import { Role, RoleSchema } from '../roles/schemas/role.schema';
import { ActivityLogModule } from '../activity-log/activity-log.module';
import { UsersModule } from '../users/users.module';
import { ChatGroupsModule } from '../chat-groups/chat-groups.module';
import { HandoversModule } from '../handovers/handovers.module';
import { ProjectAccessModule } from '../../common/access/project-access.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Role.name, schema: RoleSchema },
    ]),
    ActivityLogModule,
    UsersModule,
    ChatGroupsModule,
    HandoversModule,
    ProjectAccessModule,
  ],
  providers: [ProjectsService],
  controllers: [ProjectsController],
  exports: [ProjectsService, MongooseModule],
})
export class ProjectsModule {}
