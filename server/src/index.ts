import { createApp } from "./app.ts";

const port = Number(process.env.PORT ?? 3001);
const app = createApp();

console.log(`VNPlayer server running on http://localhost:${port} (Bun ${Bun.version})`);

export default {
  port,
  fetch: app.fetch,
};
