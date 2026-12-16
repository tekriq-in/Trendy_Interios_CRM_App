import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BlockersService } from './blockers.service';
import { BlockersController } from './blockers.controller';
import { Blocker, BlockerSchema } from './schemas/blocker.schema';
import { Project, ProjectSchema } from '../projects/schemas/project.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Role, RoleSchema } from '../roles/schemas/role.schema';
import { ActivityLogModule } from '../activity-log/activity-log.module';
import { ProjectAccessModule } from '../../common/access/project-access.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Blocker.name, schema: BlockerSchema },
      { name: Project.name, schema: ProjectSchema },
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
    ]),
    ActivityLogModule,
    ProjectAccessModule,
  ],
  providers: [BlockersService],
  controllers: [BlockersController],
  exports: [BlockersService],
})
export class BlockersModule {}
