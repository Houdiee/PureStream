import "./main";
import { MAX_CENTS, MIN_CENTS } from "../functions/api/checkout";

// The donate page: how often, how much (in Australian dollars, typed in for Other), one button. The button asks
// the site's function (functions/api/checkout.ts) to open Stripe's checkout for exactly that, and goes there.
type Often = "once" | "monthly";

// The same choices once or monthly, in AUD; null is Other, the donor's own amount.
const AMOUNTS: (number | null)[] = [5, 10, 20, null];
// The function's own bounds, so the page says so before asking.
const MIN = MIN_CENTS / 100;
const MAX = MAX_CENTS / 100;

const AMOUNT = "h-11 rounded-xl text-sm font-medium whitespace-nowrap transition-colors";
const AMOUNT_ON = "bg-white/15 text-white ring-1 ring-white/30";
const AMOUNT_OFF = "bg-white/[0.05] text-white/75 hover:bg-white/10 hover:text-white";
// How often: chosen, it looks like a chosen amount.
const ON = AMOUNT_ON;
const OFF = "text-white/40 hover:text-white";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const amounts = byId("amounts");
const other = byId("other");
const otherAmount = byId<HTMLInputElement>("other-amount");
const donate = byId<HTMLButtonElement>("donate");
const error = byId("donate-error");
const bounds = byId("other-bounds");
const toggles = [...document.querySelectorAll<HTMLButtonElement>("[data-often]")];

// Monthly, $10 AUD first.
let often: Often = "monthly";
let chosen = AMOUNTS.indexOf(10);
let opening = false;

// Every amount carries its currency: "$10 AUD", "$12.50 AUD", "$1,000 AUD".
const aud = (dollars: number) =>
  `$${dollars.toLocaleString("en-AU", { minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2, maximumFractionDigits: 2 })} AUD`;
// The amount to give, in dollars, or null while Other is empty or out of bounds.
const dollars = (): number | null => {
  const preset = AMOUNTS[chosen];
  if (preset) return preset;
  const typed = Math.round(Number(otherAmount.value) * 100) / 100;
  return otherAmount.value !== "" && typed >= MIN && typed <= MAX ? typed : null;
};

// The amounts, made once (the toggle says once or monthly, so they stay short: "$10 AUD", never "/mo"), and only
// updated after, so a chosen one keeps the keyboard's focus.
const amountButtons = AMOUNTS.map((amount, i) => {
  const b = document.createElement("button");
  b.textContent = amount === null ? "Other" : aud(amount);
  b.setAttribute("role", "radio");
  b.addEventListener("click", () => {
    choose(i);
    if (amount === null) otherAmount.focus();
  });
  return b;
});
amounts.replaceChildren(...amountButtons);
otherAmount.min = String(MIN);
otherAmount.max = String(MAX);
bounds.textContent = `Enter an amount from ${aud(MIN)} to ${aud(MAX)}`;

const choose = (i: number) => {
  chosen = i;
  error.hidden = true;
  render();
};

// A radio group as the keyboard expects one: a single tab stop (the chosen one), arrow keys to move and choose.
const asRadioGroup = (buttons: HTMLButtonElement[], current: () => number, pick: (i: number) => void) =>
  buttons.forEach((b) =>
    b.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = (current() + step + buttons.length) % buttons.length;
      pick(next);
      buttons[next]?.focus();
    }),
  );

const render = () => {
  for (const t of toggles) {
    const on = t.dataset.often === often;
    t.className = `h-10 rounded-lg text-sm font-medium transition-colors ${on ? ON : OFF}`;
    t.setAttribute("aria-checked", String(on));
    t.tabIndex = on ? 0 : -1;
  }
  amountButtons.forEach((b, i) => {
    b.setAttribute("aria-checked", String(i === chosen));
    b.className = `${AMOUNT} ${i === chosen ? AMOUNT_ON : AMOUNT_OFF}`;
    b.tabIndex = i === chosen ? 0 : -1;
  });
  other.hidden = AMOUNTS[chosen] !== null;
  // The button says exactly what happens: "Donate $10 AUD", "Give $10 AUD a month"; with Other still empty, just
  // "Donate". The bounds show only once a typed amount falls outside them.
  const amount = dollars();
  const outOfBounds = AMOUNTS[chosen] === null && otherAmount.value !== "" && amount === null;
  bounds.hidden = !outOfBounds;
  donate.disabled = opening || amount === null;
  donate.textContent = opening
    ? "Opening checkout…"
    : often === "once"
      ? amount === null
        ? "Donate"
        : `Donate ${aud(amount)}`
      : amount === null
        ? "Give monthly"
        : `Give ${aud(amount)} a month`;
};

const fail = (message: string) => {
  opening = false;
  error.textContent = message;
  error.hidden = false;
  render();
};

donate.addEventListener("click", async () => {
  const amount = dollars();
  if (amount === null) return;
  opening = true;
  error.hidden = true;
  render();
  const reply = await fetch("/api/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ often, cents: Math.round(amount * 100) }),
  }).catch(() => null);
  const body = (await reply?.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (body?.url) window.location.assign(body.url);
  else fail(body?.error ?? "Couldn't reach the checkout. Check your connection and try again");
});

const chooseOften = (i: number) => {
  often = toggles[i]?.dataset.often as Often;
  error.hidden = true;
  render();
};
toggles.forEach((t, i) => t.addEventListener("click", () => chooseOften(i)));
asRadioGroup(toggles, () => toggles.findIndex((t) => t.dataset.often === often), chooseOften);
asRadioGroup(amountButtons, () => chosen, choose);
otherAmount.addEventListener("input", render);

// The site's Stripe settings decide test or live, and the portal for monthly donors (Manage or cancel): asked
// from the function, so the page always matches the key in use. Not set up: the link stays hidden, and Donate
// answers why.
const manage = byId<HTMLAnchorElement>("manage");
manage.parentElement!.hidden = true;
void fetch("/api/checkout")
  .then((reply) => reply.json() as Promise<{ mode?: "test" | "live"; manage?: string }>)
  .then(({ mode, manage: url }) => {
    if (url) {
      manage.href = url;
      manage.parentElement!.hidden = false;
    }
    byId("test-mode").hidden = mode !== "test";
  })
  .catch(() => {});

// Back from Stripe's checkout: thank them instead.
if (new URLSearchParams(window.location.search).has("thanks")) {
  byId("give").hidden = true;
  byId("thanks").hidden = false;
}

// Back from Stripe with the browser's back button: the page may come from the cache, still "Opening checkout…".
window.addEventListener("pageshow", () => {
  opening = false;
  render();
});

render();
