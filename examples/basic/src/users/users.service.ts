import { ConflictException, Injectable } from '@nestjs/common';
import type { Static } from '@sinclair/typebox';
import { Subject } from 'rxjs';
import type { CreateUser, ListUsersQuery, UpdateUser, User } from './users.schemas';
import { UserNotFoundError } from './user-not-found.error';

type StoredUser = User & { passwordHash: string };

@Injectable()
export class UsersService {
  private readonly users = new Map<number, StoredUser>();
  private nextId = 1;
  readonly events$ = new Subject<{ type: 'created' | 'updated' | 'deleted'; id: number }>();

  async create(input: Static<typeof CreateUser>): Promise<StoredUser> {
    if ([...this.users.values()].some((u) => u.email === input.email)) {
      throw new ConflictException({ message: 'Email already in use', errorCode: 'EMAIL_TAKEN' });
    }
    const user: StoredUser = {
      id: this.nextId++,
      email: input.email,
      name: input.name,
      role: input.role ?? 'member',
      createdAt: new Date().toISOString(),
      passwordHash: await Bun.password.hash(input.password),
    };
    this.users.set(user.id, user);
    this.events$.next({ type: 'created', id: user.id });
    return user;
  }

  list(query: Static<typeof ListUsersQuery>) {
    let items = [...this.users.values()];
    if (query.role) items = items.filter((u) => u.role === query.role);
    if (query.q) {
      const q = query.q.toLowerCase();
      items = items.filter((u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
    }
    const start = (query.page - 1) * query.limit;
    return { items: items.slice(start, start + query.limit), page: query.page, limit: query.limit, total: items.length };
  }

  get(id: number): StoredUser {
    const user = this.users.get(id);
    if (!user) throw new UserNotFoundError(id);
    return user;
  }

  update(id: number, patch: Static<typeof UpdateUser>): StoredUser {
    const user = this.get(id);
    Object.assign(user, patch);
    this.events$.next({ type: 'updated', id });
    return user;
  }

  remove(id: number): void {
    this.get(id);
    this.users.delete(id);
    this.events$.next({ type: 'deleted', id });
  }
}
