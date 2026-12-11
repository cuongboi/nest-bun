import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';

/** Version-neutral: /api/health. Excluded from docs with `^/api/health$`. */
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}
