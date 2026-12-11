import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersV2Controller } from './users-v2.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [UsersController, UsersV2Controller],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
