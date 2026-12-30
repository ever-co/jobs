import { Module } from '@nestjs/common';
import { FreshRemoteRolesService } from './freshremoteroles.service';

@Module({
  providers: [FreshRemoteRolesService],
  exports: [FreshRemoteRolesService],
})
export class FreshRemoteRolesModule {}
