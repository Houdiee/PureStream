// Fills the store frames with the landing page's own UI (its [data-shot] pieces), and with ?frame=…
// shows only that frame at the page's top left, for render.sh to capture.

const frame = new URLSearchParams(window.location.search).get("frame");
if (frame) {
  document.body.classList.add("one");
  for (const f of document.querySelectorAll<HTMLElement>("[data-frame]")) f.hidden = f.dataset.frame !== frame;
}

const landing = new DOMParser().parseFromString(await (await fetch("/")).text(), "text/html");
for (const place of document.querySelectorAll<HTMLElement>("[data-place]")) {
  const piece = landing.querySelector(`[data-shot="${place.dataset.place}"]`);
  if (piece) place.append(document.importNode(piece, true));
}
