import { API_URLS, SITE_URLS } from "./urls";

// Dev builds use the API and the website on this machine; release builds the deployed ones.
export const API_URL = import.meta.env.DEV ? API_URLS.dev : API_URLS.release;
// The website: its pages are SITE_URL, share/ and donate/, at the domain's root.
export const SITE_URL = import.meta.env.DEV ? SITE_URLS.dev : SITE_URLS.release;
// Where Donate goes (the popup's last line, the occasional ask): the donate page, which links to Stripe.
export const DONATE_URL = `${SITE_URL}donate/`;
