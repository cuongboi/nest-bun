export interface ScalarOptions {
  /** Page title. Default: the document's `info.title`. */
  title?: string;
  /**
   * Script URL of `@scalar/api-reference`. Pin a version in production,
   * e.g. `https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.34.0`, or serve a self-hosted copy.
   */
  cdn?: string;
  /** Embed the spec in the page instead of fetching `jsonPath`. Default false. */
  embedSpec?: boolean;
  /** Any Scalar configuration (theme, layout, hideModels, authentication, ...). Passed through as-is. */
  configuration?: Record<string, unknown>;
  /** Extra HTML injected into `<head>` (e.g. custom CSS). */
  customHead?: string;
}

export const DEFAULT_SCALAR_CDN = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** JSON safe to inline inside a <script> element. */
const safeJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function renderScalarHtml(params: { title: string; specUrl: string; spec?: unknown; options?: ScalarOptions }): string {
  const { options = {} } = params;
  const config: Record<string, unknown> = { ...(options.configuration ?? {}) };
  if (options.embedSpec && params.spec) config.content = params.spec;
  else config.url = params.specUrl;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(options.title ?? params.title)}</title>
    ${options.customHead ?? ''}
  </head>
  <body>
    <div id="app"></div>
    <script src="${escapeHtml(options.cdn ?? DEFAULT_SCALAR_CDN)}"></script>
    <script>
      Scalar.createApiReference('#app', ${safeJson(config)});
    </script>
  </body>
</html>`;
}
