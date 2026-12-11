import { createApp } from './bootstrap';

const app = await createApp();
const port = Number(process.env.PORT ?? 3000);
await app.listen(port);

const url = await app.getUrl();
console.log(`API      ${url}/api/v1/users`);
console.log(`Docs     ${url}/docs`);
console.log(`OpenAPI  ${url}/openapi.json`);
console.log(`WS       ${url.replace(/^http/, 'ws')}/ws`);
