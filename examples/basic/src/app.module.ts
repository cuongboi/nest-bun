import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { TypeBoxModule } from 'nest-bun/typebox';
import { RequestIdMiddleware } from './common/request-id.middleware';
import { EventsModule } from './events/events.module';
import { HealthModule } from './health/health.module';
import { InternalModule } from './internal/internal.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    // registers TypeBoxValidationPipe globally + common string formats
    TypeBoxModule.forRoot(),
    UsersModule,
    EventsModule,
    InternalModule,
    HealthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
