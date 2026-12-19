// Same-origin sync relay: POST/GET/DELETE under /api/sync/v1/...
// Deployed with every release through the upgraded Direct Upload
// helper (`deploy dist --functions-dir <bundle>`, docs/SYNC.md),
// which injects the D1 binding (env.DB, root wrangler.toml) and
// refuses static-only deploys that would drop this Function.
import { handleRelay, type RelayEnv } from "../../../worker/relay";

interface PagesContext {
  request: Request;
  env: RelayEnv;
}

export const onRequest = ({ request, env }: PagesContext): Promise<Response> => handleRelay(request, env, "/api/sync");
