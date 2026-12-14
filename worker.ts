import crypto from 'node:crypto';
import { handleAsNodeRequest } from 'cloudflare:node';
import {
  INTERNAL_D1_CTX_HEADER,
  registerRequestD1Binding,
  runWithCloudflareD1Binding,
  unregisterRequestD1Binding,
  type CloudflareD1BindingLike,
} from './server/cloudflareD1.ts';
import { createApiApp } from './server/createApiApp.ts';

const WORKER_HTTP_PORT = 3000;
const app = createApiApp();
app.listen(WORKER_HTTP_PORT);

interface WorkerEnv {
  ASSETS?: { fetch(request: Request): Promise<Response> };
  DB?: CloudflareD1BindingLike;
  [key: string]: unknown;
}

function isD1Binding(val: unknown): val is CloudflareD1BindingLike {
  return (
    Boolean(val) &&
    typeof val === 'object' &&
    typeof (val as CloudflareD1BindingLike).prepare === 'function'
  );
}

async function dispatchToNodeApi(
  request: Request,
  d1Binding: CloudflareD1BindingLike | null
): Promise<Response> {
  const headers = new Headers(request.headers);
  // Always strip untrusted client-supplied internal context header
  headers.delete(INTERNAL_D1_CTX_HEADER);

  let reqId: string | undefined;
  if (d1Binding) {
    reqId = crypto.randomUUID();
    registerRequestD1Binding(reqId, d1Binding);
    headers.set(INTERNAL_D1_CTX_HEADER, reqId);
  }

  const forwardedRequest = new Request(request, { headers });

  try {
    return await runWithCloudflareD1Binding(d1Binding, () =>
      handleAsNodeRequest(WORKER_HTTP_PORT, forwardedRequest)
    );
  } finally {
    unregisterRequestD1Binding(reqId);
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    let d1Binding: CloudflareD1BindingLike | null = isD1Binding(env?.DB) ? env.DB : null;

    for (const [key, value] of Object.entries(env || {})) {
      if (typeof value === 'string') {
        process.env[key] = value;
      } else if (!d1Binding && isD1Binding(value)) {
        d1Binding = value;
      }
    }

    const explicitAppUrl = typeof env?.['APP_URL'] === 'string' ? env['APP_URL'].trim() : '';
    process.env['APP_URL'] = explicitAppUrl || new URL(request.url).origin;

    const { pathname } = new URL(request.url);
    if (
      pathname.startsWith('/api/') ||
      pathname === '/auth/callback' ||
      pathname === '/auth/callback/'
    ) {
      return dispatchToNodeApi(request, d1Binding);
    }

    if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }

    return dispatchToNodeApi(request, d1Binding);
  },
};
