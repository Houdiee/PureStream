import { Result, ok, err } from "neverthrow";
import { type Platform, type PlatformError, PlatformErr } from "./platform";
import type { PlatformName } from "../model";
import { primevideo } from "./primevideo";
import { netflix } from "./netflix";
import { hbomax } from "./hbomax";
import { paramountplus } from "./paramountplus";
import { disneyplus } from "./disneyplus";
import { crunchyroll } from "./crunchyroll";
import { appletv } from "./appletv";

// Every platform by its name: the compiler checks each adapter is there, under its own name.
const BY_NAME = { primevideo, netflix, hbomax, paramountplus, disneyplus, crunchyroll, appletv } satisfies {
  [K in PlatformName]: Platform & { name: K };
};
const PLATFORMS: Platform[] = Object.values(BY_NAME);

const domainOf = ({ name, domain }: Platform) => domain ?? `${name}.com`;
export const PLATFORM_MATCHES = PLATFORMS.map((platform) => `*://*.${domainOf(platform)}/*`);

export const getPlatform = (url: string): Result<Platform, PlatformError> => {
  // By the address's host, so a site's name elsewhere in it (a query, another domain) never counts.
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  const match = PLATFORMS.find((platform) => host === domainOf(platform) || host.endsWith(`.${domainOf(platform)}`));
  return match ? ok(match) : err(PlatformErr.UnsupportedPlatform(url));
};
