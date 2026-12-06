import { onRequestGet, onRequestPost, type Env } from "./checkout";

// The site on Cloudflare: /api/checkout runs the donate page's checkout; every other address is the built site, served
// from dist/ as wrangler.jsonc sets out (its 404 page, the slash added to /share, public/_headers).
type WorkerEnv = Env & { ASSETS: { fetch: (request: Request) => Promise<Response> } };

export default {
  fetch: async (request: Request, env: WorkerEnv): Promise<Response> => {
    if (new URL(request.url).pathname !== "/api/checkout") return env.ASSETS.fetch(request);
    if (request.method === "GET") return onRequestGet({ env });
    if (request.method === "POST") return onRequestPost({ request, env });
    return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
  },
};
