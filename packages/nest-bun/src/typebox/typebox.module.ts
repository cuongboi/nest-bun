import { Module, type DynamicModule } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { registerTypeBoxFormats } from './formats';
import { TYPEBOX_PIPE_OPTIONS, TypeBoxValidationPipe, type TypeBoxPipeOptions } from './pipe';

export interface TypeBoxModuleOptions extends TypeBoxPipeOptions {
  /** Register the validation pipe globally (APP_PIPE). Default true. */
  global?: boolean;
  /** Register common string formats (email, uuid, date-time, ...). Default true. */
  formats?: boolean;
}

@Module({})
export class TypeBoxModule {
  static forRoot(options: TypeBoxModuleOptions = {}): DynamicModule {
    if (options.formats !== false) registerTypeBoxFormats();
    const { global = true, formats: _formats, ...pipeOptions } = options;
    return {
      module: TypeBoxModule,
      global: true,
      providers: [
        { provide: TYPEBOX_PIPE_OPTIONS, useValue: pipeOptions },
        ...(global ? [{ provide: APP_PIPE, useClass: TypeBoxValidationPipe }] : []),
      ],
      exports: [TYPEBOX_PIPE_OPTIONS],
    };
  }
}
