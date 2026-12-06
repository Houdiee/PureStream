// /api/checkout, the donate page's Stripe checkout: a Cloudflare Pages Function, run by the dev server too. GET answers
// { mode, manage }, POST { often, cents } starts a checkout and answers { url }. Its Stripe settings: docs/website.md,
// Donations.

export type Env = { STRIPE_SECRET_KEY?: string; STRIPE_DONATION_PRODUCT?: string; STRIPE_PORTAL_URL?: string };
type Often = "once" | "monthly";
type Stripe = { mode: "test" | "live"; key: string; product: string; portal: string };

// Donations are in Australian dollars (charged and paid out in AUD, so no conversion), whole cents, within these
// bounds.
export const MIN_CENTS = 100;
export const MAX_CENTS = 100_000;

// The Stripe API version every request names: the account's default when it was pinned.
const STRIPE_VERSION = "2026-11-18.endive";

// "$1,000 AUD": each amount with its currency, as the page shows them.
const aud = (cents: number) => `$${String(cents / 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} AUD`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// The environment's Stripe settings, or why they can't be used.
const stripeOf = (env: Env): Stripe | { error: string } => {
  const { STRIPE_SECRET_KEY: key, STRIPE_DONATION_PRODUCT: product, STRIPE_PORTAL_URL: portal } = env;
  if (!key || !product || !portal) return { error: "Donations aren't set up yet" };
  // Restricted keys only: a full secret key (sk_) could do anything with the account if it leaked.
  const mode = /^rk_test_/.test(key) ? "test" : /^rk_live_/.test(key) ? "live" : null;
  if (!mode) return { error: "Donations aren't set up correctly" };
  // Stripe's test-mode portal links carry "test_".
  if (portal.includes("/test_") !== (mode === "test")) return { error: "Stripe settings mix test and live" };
  return { mode, key, product, portal };
};

// The donor's choice, or null for anything else (the page only sends valid ones).
const choiceOf = (body: unknown): { often: Often; cents: number } | null => {
  if (typeof body !== "object" || body === null) return null;
  const { often, cents } = body as { often?: unknown; cents?: unknown };
  if (often !== "once" && often !== "monthly") return null;
  if (typeof cents !== "number" || !Number.isInteger(cents) || cents < MIN_CENTS || cents > MAX_CENTS) return null;
  return { often, cents };
};

export const onRequestGet = async ({ env }: { env: Env }): Promise<Response> => {
  const stripe = stripeOf(env);
  return "error" in stripe ? json(stripe, 503) : json({ mode: stripe.mode, manage: stripe.portal });
};

export const onRequestPost = async ({ request, env }: { request: Request; env: Env }): Promise<Response> => {
  const stripe = stripeOf(env);
  if ("error" in stripe) return json(stripe, 503);
  // Only the site's own donate page starts a checkout.
  const origin = new URL(request.url).origin;
  if (request.headers.get("origin") !== origin) return json({ error: "Not allowed" }, 403);
  const choice = choiceOf(await request.json().catch(() => null));
  if (!choice) return json({ error: `Choose an amount between ${aud(MIN_CENTS)} and ${aud(MAX_CENTS)}` }, 400);

  const form = new URLSearchParams({
    mode: choice.often === "once" ? "payment" : "subscription",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "aud",
    "line_items[0][price_data][unit_amount]": String(choice.cents),
    "line_items[0][price_data][product]": stripe.product,
    // Stripe's Managed Payments (on by default) refuses donations.
    "managed_payments[enabled]": "false",
    success_url: `${origin}/donate/?thanks`,
    cancel_url: `${origin}/donate/`,
  });
  if (choice.often === "once") form.set("submit_type", "donate");
  else form.set("line_items[0][price_data][recurring][interval]", "month");

  const reply = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    // Pinned, so a change to the account's default version can't change what these parameters mean.
    headers: {
      authorization: `Bearer ${stripe.key}`,
      "content-type": "application/x-www-form-urlencoded",
      "stripe-version": STRIPE_VERSION,
    },
    body: form,
  }).catch(() => null);
  const session = (await reply?.json().catch(() => null)) as { url?: string; error?: { message?: string } } | null;
  if (!reply?.ok || !session?.url) {
    console.error("checkout failed", reply?.status, session?.error?.message);
    return json({ error: "Couldn't open the checkout. Try again in a moment" }, 502);
  }
  return json({ url: session.url });
};
