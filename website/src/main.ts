// The visitor's browser gets the white download button: Firefox's on Firefox, Chrome's everywhere else (Edge, Brave,
// Opera and the rest install from the Chrome Web Store).
const swap = (a: HTMLElement, b: HTMLElement) => ([a.className, b.className] = [b.className, a.className]);

for (const group of document.querySelectorAll("[data-downloads]")) {
  const chrome = group.querySelector<HTMLElement>('[data-store="chrome"]');
  const firefox = group.querySelector<HTMLElement>('[data-store="firefox"]');
  if (!chrome || !firefox || !navigator.userAgent.includes("Firefox")) continue;
  swap(chrome, firefox);
  firefox.after(chrome);
}

// The severity example: one action pressed per severity, as the popup holds one choice for each.
for (const group of document.querySelectorAll<HTMLElement>("[data-choice]"))
  group.addEventListener("click", (e) => {
    const picked = (e.target as Element).closest("button");
    if (picked) for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === picked));
  });
