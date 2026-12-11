import { Module } from '@nestjs/common';
import { AdminController, InternalController } from './internal.controller';

@Module({ controllers: [InternalController, AdminController] })
export class InternalModule {}
