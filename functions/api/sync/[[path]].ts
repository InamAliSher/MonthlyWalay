// Same-origin sync relay: POST/GET/DELETE under /api/sync/v1/...
// Deployed only by `wrangler pages deploy` (see docs/SYNC.md); the
// Direct Upload helper ships static files only and cannot include
// this Function or its D1 binding (env.DB, root wrangler.toml).
import { handleRelay, type RelayEnv } from "../../../worker/relay";

interface PagesContext {
  request: Request;
  env: RelayEnv;
}

export const onRequest = ({ request, env }: PagesContext): Promise<Response> => handleRelay(request, env, "/api/sync");
