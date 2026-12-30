import { Module } from '@nestjs/common';
import { TheJobsApiService } from './thejobsapi.service';

@Module({
  providers: [TheJobsApiService],
  exports: [TheJobsApiService],
})
export class TheJobsApiModule {}
