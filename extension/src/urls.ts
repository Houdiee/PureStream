// The API's and the website's addresses, dev and release, kept apart from the choice between them (url.ts) so that
// wxt.config.ts, which runs in Node and has no dev flag, can use them in the manifest. Release needs HTTPS (the reporter
// ID is a secret), and share links carry the site's, so the released ones must stay the same.
export const API_URLS = { dev: "http://localhost:8080/", release: "https://api.purestream.dev/" } as const;
export const SITE_URLS = { dev: "http://localhost:5173/", release: "https://purestream.dev/" } as const;
