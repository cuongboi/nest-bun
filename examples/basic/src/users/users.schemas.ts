import { Type, type Static } from '@sinclair/typebox';
import { TypeBoxDto } from 'nest-bun/typebox';

export const Role = Type.Union([Type.Literal('admin'), Type.Literal('member')], { $id: 'Role' });

export const User = Type.Object(
  {
    id: Type.Integer({ minimum: 1 }),
    email: Type.String({ format: 'email' }),
    name: Type.String({ minLength: 1, maxLength: 100 }),
    role: Role,
    createdAt: Type.String({ format: 'date-time' }),
  },
  { $id: 'User', description: 'A user account' },
);
export type User = Static<typeof User>;

export const CreateUser = Type.Object(
  {
    email: Type.String({ format: 'email', errorMessage: 'must be a valid email address' }),
    name: Type.String({ minLength: 1, maxLength: 100 }),
    role: Type.Optional(Role),
    password: Type.String({ minLength: 8, writeOnly: true }),
  },
  { $id: 'CreateUser', additionalProperties: false },
);

export const UpdateUser = Type.Partial(Type.Omit(CreateUser, ['password']), { $id: 'UpdateUser' });

export const ListUsersQuery = Type.Object({
  page: Type.Integer({ minimum: 1, default: 1, description: 'Page number (1-based)' }),
  limit: Type.Integer({ minimum: 1, maximum: 100, default: 20 }),
  role: Type.Optional(Role),
  q: Type.Optional(Type.String({ description: 'Search in name and email' })),
});

export const UserIdParams = Type.Object({ id: Type.Integer({ minimum: 1 }) });

export const UserList = Type.Object(
  {
    items: Type.Array(User),
    page: Type.Integer(),
    limit: Type.Integer(),
    total: Type.Integer(),
  },
  { $id: 'UserList' },
);

export class CreateUserDto extends TypeBoxDto(CreateUser) {}
export class UpdateUserDto extends TypeBoxDto(UpdateUser) {}
export class ListUsersQueryDto extends TypeBoxDto(ListUsersQuery) {}
export class UserIdParamsDto extends TypeBoxDto(UserIdParams) {}
