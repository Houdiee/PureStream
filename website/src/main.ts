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
