import { handle } from "./app.ts";

const server = Bun.serve({ port: Number(process.env.PORT ?? 3000), fetch: handle });
console.log(`http://localhost:${server.port}`);
