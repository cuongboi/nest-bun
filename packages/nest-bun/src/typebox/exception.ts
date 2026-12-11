import { BadRequestException } from '@nestjs/common';
import type { TypeBoxIssue } from './validate';

export type ValidationSource = 'body' | 'query' | 'param' | 'custom' | string;

export interface TypeBoxValidationErrorBody {
  statusCode: 400;
  errorCode: 'VALIDATION_FAILED';
  message: string;
  source: ValidationSource;
  errors: Array<{ path: string; message: string; type: number }>;
}

/** 400 with a stable, machine-readable body. */
export class TypeBoxValidationException extends BadRequestException {
  override readonly errorCode = 'VALIDATION_FAILED';

  constructor(
    readonly issues: TypeBoxIssue[],
    readonly source: ValidationSource = 'body',
  ) {
    const body: TypeBoxValidationErrorBody = {
      statusCode: 400,
      errorCode: 'VALIDATION_FAILED',
      message: `Validation failed (${source})`,
      source,
      errors: issues.map(({ path, message, type }) => ({ path, message, type })),
    };
    super(body);
  }
}
