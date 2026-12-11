import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Sse,
  UploadedFile,
  UseFilters,
  UseInterceptors,
  type MessageEvent,
} from '@nestjs/common';
import { Type } from '@sinclair/typebox';
import { map, type Observable } from 'rxjs';
import { BunFileInterceptor, type UploadedBunFile } from 'nest-bun/platform-bun';
import { Serialize, TypeBoxPipe } from 'nest-bun/typebox';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from 'nest-bun/openapi';
import { UserNotFoundFilter } from './user-not-found.filter';
import {
  CreateUserDto,
  ListUsersQueryDto,
  UpdateUserDto,
  User,
  UserIdParamsDto,
  UserList,
} from './users.schemas';
import { UsersService } from './users.service';

const NotFound = Type.Object({
  statusCode: Type.Literal(404),
  errorCode: Type.Literal('USER_NOT_FOUND'),
  message: Type.String(),
  userId: Type.Integer(),
}, { $id: 'UserNotFound' });

@ApiTags('Users')
@ApiBearerAuth()
@UseFilters(UserNotFoundFilter)
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Post()
  @ApiOperation({ summary: 'Create a user' })
  @Serialize(User)
  create(@Body() body: CreateUserDto) {
    return this.users.create(body);
  }

  @Get()
  @ApiOperation({ summary: 'List users', description: 'Paginated, filterable by role and text.' })
  @Serialize(UserList)
  list(@Query() query: ListUsersQueryDto) {
    return this.users.list(query);
  }

  @Sse('events')
  @ApiOperation({ summary: 'Stream user changes (Server-Sent Events)' })
  events(): Observable<MessageEvent> {
    return this.users.events$.pipe(map((e) => ({ type: e.type, data: e })));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a user' })
  @ApiNotFoundResponse({ schema: NotFound, description: 'No user with this id' })
  @Serialize(User)
  get(@Param() params: UserIdParamsDto) {
    return this.users.get(params.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a user' })
  @ApiNotFoundResponse({ schema: NotFound })
  @Serialize(User)
  update(@Param('id', new TypeBoxPipe(Type.Integer({ minimum: 1 }))) id: number, @Body() body: UpdateUserDto) {
    return this.users.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a user' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ schema: NotFound })
  remove(@Param() params: UserIdParamsDto) {
    this.users.remove(params.id);
  }

  @Post(':id/avatar')
  @UseInterceptors(BunFileInterceptor('avatar', { maxFileSize: 2 * 1024 * 1024, mimeTypes: ['image/*'], required: true }))
  @ApiOperation({ summary: 'Upload an avatar (multipart)' })
  @ApiResponse({
    status: 201,
    schema: Type.Object({ id: Type.Integer(), filename: Type.String(), size: Type.Integer(), mimetype: Type.String() }),
  })
  async avatar(@Param() params: UserIdParamsDto, @UploadedFile() file: UploadedBunFile) {
    const user = this.users.get(params.id);
    return { id: user.id, filename: file.originalname, size: file.size, mimetype: file.mimetype };
  }
}
