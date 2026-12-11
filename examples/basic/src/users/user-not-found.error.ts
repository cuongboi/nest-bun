/** Domain error, translated to HTTP 404 by UserNotFoundFilter (shows a scoped filter). */
export class UserNotFoundError extends Error {
  constructor(readonly userId: number) {
    super(`User ${userId} not found`);
    this.name = 'UserNotFoundError';
  }
}
