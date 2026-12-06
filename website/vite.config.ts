import { defineConfig, loadEnv, type Plugin } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { onRequestGet, onRequestPost, type Env } from "./functions/api/checkout.ts";

// A page's address without its slash (/share, /donate) is sent to the slashed one, as Cloudflare Pages does
// for folders; the browser keeps a share link's #. Otherwise the dev server would answer with the homepage.
const PAGES = ["share", "donate", "store"];
const slashes = (): Plugin => ({
  name: "page-slashes",
  configureServer: (server) =>
    void server.middlewares.use((req, res, next) => {
      const [path, query] = (req.url ?? "").split("?");
      if (!PAGES.some((page) => path === `/${page}`)) return next();
      res.statusCode = 301;
      res.setHeader("Location", `${path}/${query === undefined ? "" : `?${query}`}`);
      res.end();
    }),
});

// The checkout function's settings for the dev server: website/.env.local (gitignored), read as Vite reads env files.
// Production has them in Cloudflare's settings instead. No VITE_ prefix, so Vite never puts them in a page.
const envFor = (mode: string): Env => loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "STRIPE_");

// The donate page's function (functions/api/checkout.ts), run by the dev server as Cloudflare runs it in
// production, with the settings from .env.local.
const checkout = (): Plugin => ({
  name: "checkout-function",
  configureServer: (server) =>
    void server.middlewares.use("/api/checkout", async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const request = new Request(`http://${req.headers.host}/api/checkout`, {
        method: req.method,
        headers: Object.entries(req.headers).flatMap(([name, value]) => (typeof value === "string" ? [[name, value]] : [])),
        body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
      });
      const env = envFor(server.config.mode);
      const reply =
        req.method === "POST"
          ? await onRequestPost({ request, env })
          : req.method === "GET"
            ? await onRequestGet({ env })
            : new Response(null, { status: 405 });
      res.statusCode = reply.status;
      reply.headers.forEach((value, name) => res.setHeader(name, value));
      res.end(await reply.text());
    }),
});

export default defineConfig({
  // Served at the domain's root: the landing page (/), the share page (/share/), the donate page (/donate/) and the
  // page for any other address.
  base: "/",
  plugins: [tailwindcss(), slashes(), checkout()],
  build: { rollupOptions: { input: { main: "index.html", share: "share/index.html", donate: "donate/index.html", notFound: "404.html" } } },
});
