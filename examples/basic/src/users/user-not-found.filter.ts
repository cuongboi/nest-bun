import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { UserNotFoundError } from './user-not-found.error';

@Catch(UserNotFoundError)
export class UserNotFoundFilter implements ExceptionFilter {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: UserNotFoundError, host: ArgumentsHost): void {
    const { httpAdapter } = this.adapterHost;
    const ctx = host.switchToHttp();
    httpAdapter.reply(
      ctx.getResponse(),
      {
        statusCode: 404,
        errorCode: 'USER_NOT_FOUND',
        message: exception.message,
        userId: exception.userId,
        path: httpAdapter.getRequestUrl(ctx.getRequest()),
      },
      404,
    );
  }
}
