# nest-bun (monorepo)

NestJS 12 on Bun: an HTTP + WebSocket adapter, TypeBox DTO validation, and OpenAPI 3.1 generation served with Scalar.

**Usage docs: [packages/nest-bun/README.md](packages/nest-bun/README.md)** (also shown on npm).

## Layout

| Path | Contents |
| --- | --- |
| `packages/nest-bun` | The published `nest-bun` package (`nest-bun/platform-bun`, `nest-bun/typebox`, `nest-bun/openapi`) |
| `examples/basic` | Full example app with e2e tests; imports `nest-bun/*` straight from source via tsconfig `paths` |

## Development

```bash
bun install
bun test                 # unit + e2e
bun run typecheck
bun run build            # packages/nest-bun/dist
bun run example          # http://localhost:3000/docs
```

## Releasing

```bash
bun run release:check   # typecheck, tests, build, npm pack --dry-run
bun run release         # bumpp: pick version -> commit, tag vX.Y.Z, push
```

Pushing a `v*` tag runs [.github/workflows/release.yml](.github/workflows/release.yml), which tests, builds and publishes to npm via **Trusted Publishing** (OIDC, no `NPM_TOKEN`, with provenance), then creates a GitHub release. Prerelease versions (`1.0.0-beta.0`) publish under the `next` dist-tag.

One-time setup on npmjs.com → `nest-bun` → Settings → Trusted Publisher → GitHub Actions: user `cuongboi`, repository `nest-bun`, workflow filename `release.yml`.
