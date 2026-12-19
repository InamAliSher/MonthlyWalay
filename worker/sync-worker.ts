// Monthly Walay sync relay, standalone Worker entry point.
// The handler itself lives in worker/relay.ts and is shared with the
// same-origin Pages Function (functions/api/sync/[[path]].ts), which
// is the preferred deployment: no extra origin, no CORS. This entry
// exists for a dedicated relay hostname if one is ever needed.
// Paths here are root-relative: /v1/households, /v1/ops, /v1/household.
import { handleRelay, type RelayEnv } from "./relay";

export default {
  fetch(request: Request, env: RelayEnv): Promise<Response> {
    return handleRelay(request, env);
  }
};
