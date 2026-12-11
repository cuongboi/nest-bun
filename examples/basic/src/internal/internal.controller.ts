import { Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from './api-key.guard';

/** Hidden from the OpenAPI document by the regex `^/api/v\\d+/internal(/|$)` in main.ts. */
@UseGuards(ApiKeyGuard)
@Controller('internal')
export class InternalController {
  @Get('stats')
  stats() {
    return { uptime: process.uptime(), memory: process.memoryUsage().rss, bun: Bun.version };
  }

  @Post('cache/flush')
  flush() {
    return { flushed: true };
  }
}

/** Only the DELETE route is hidden (method-scoped pattern `^DELETE /api/v\\d+/admin/.*`). */
@Controller('admin')
export class AdminController {
  @Get('users/:id')
  inspect(@Param('id') id: string) {
    return { id, flags: [] };
  }

  @Delete('users/:id')
  purge(@Param('id') id: string) {
    return { purged: id };
  }
}
