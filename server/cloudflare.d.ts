declare module 'cloudflare:node' {
  import type { Server } from 'node:http';

  export function httpServerHandler(
    serverOrOptions: Server | { port: number }
  ): {
    fetch(request: Request, env?: unknown, ctx?: unknown): Promise<Response>;
  };

  export function handleAsNodeRequest(
    port: number,
    request: Request
  ): Promise<Response>;
}
