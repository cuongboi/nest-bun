import { Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { BunRequest } from 'nest-bun/platform-bun';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<BunRequest>();
    if (req.headers['x-api-key'] !== (process.env.INTERNAL_API_KEY ?? 'dev-key')) {
      throw new UnauthorizedException({ message: 'Invalid API key', errorCode: 'INVALID_API_KEY' });
    }
    return true;
  }
}
