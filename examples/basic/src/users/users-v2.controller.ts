import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from 'nest-bun/openapi';
import { Serialize } from 'nest-bun/typebox';
import { Type } from '@sinclair/typebox';
import { ListUsersQueryDto, User } from './users.schemas';
import { UsersService } from './users.service';

const UserListV2 = Type.Object(
  { data: Type.Array(User), meta: Type.Object({ page: Type.Integer(), total: Type.Integer() }) },
  { $id: 'UserListV2' },
);

/** Same resource, version 2 (URI versioning: /api/v2/users). */
@ApiTags('Users')
@Controller({ path: 'users', version: '2' })
export class UsersV2Controller {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List users (v2 envelope)' })
  @Serialize(UserListV2)
  list(@Query() query: ListUsersQueryDto) {
    const r = this.users.list(query);
    return { data: r.items, meta: { page: r.page, total: r.total } };
  }
}
