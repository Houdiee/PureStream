import type { FetchError } from "./api/client";
import type { PlatformError } from "./platforms/platform";
import type { ShareError } from "./share/link";
import { toast } from "./toast";

type AppError = FetchError | PlatformError | ShareError;
type ErrorByTag = { [E in AppError as E["tag"]]: E };

// What the viewer is shown: what went wrong in their terms, never the mechanism (no "JSON"). Each
// message gets its own error, so it can use that error's fields.
const ERROR_MESSAGES: { [Tag in keyof ErrorByTag]: (error: ErrorByTag[Tag]) => string } = {
  "PlatformError::UnsupportedPlatform": () => "This site isn't supported",
  "PlatformError::TitleNotFound": () => "Couldn't read the title on this page",
  "PlatformError::VideoNotFound": () => "Couldn't find the video on this page",
  "PlatformError::LengthNotFound": () => "Couldn't read the video's length",
  "PlatformError::EpisodeUnreadable": () => "Couldn't tell which episode is playing",
  "PlatformError::KindUnknown": () => "Couldn't tell whether this is a movie or a show",
  "PlatformError::KindConflict": () => "Couldn't tell whether this is a movie or a show",
  "PlatformError::ClockNotFound": () => "Couldn't read the player's clock",

  "NetflixError::MetadataFetchFailed": () => "Couldn't get the episode details from Netflix",
  "NetflixError::MetadataRequestFailed": (e) => `Netflix refused the episode details request (${e.status})`,
  "NetflixError::MetadataUnparseable": () => "Couldn't read Netflix's episode details",

  "FetchError::Network": () => "Can't reach the PureStream server",
  // The API's own message is written for viewers, so it's shown as it is; anything else only by its status.
  "FetchError::BadResponse": (e) => e.message || `The server returned an error (${e.status})`,
  "FetchError::JsonParse": () => "The server sent a reply PureStream couldn't read",

  "ShareError::Invalid": () => "This share link is incomplete or damaged",
  "ShareError::Encode": () => "Couldn't make a share link",
  "ShareError::Copy": () => "Couldn't copy the share link",
};

const messageOf = <Tag extends keyof ErrorByTag>(tag: Tag, error: ErrorByTag[Tag]) => ERROR_MESSAGES[tag](error);

export const toMessage = (error: AppError) => messageOf(error.tag, error);

// Can't reach the server, a server error, or too many requests at once (the HTTPS proxy's limit): a second try may
// work. A save's 429 is the API's daily limit instead (`dailyLimit`), which a retry can't lift.
const retryable = (error: AppError, dailyLimit: boolean) =>
  error.tag === "FetchError::Network" ||
  (error.tag === "FetchError::BadResponse" && (error.status >= 500 || (error.status === 429 && !dailyLimit)));

// An error toast, with "Retry" when trying again may work. The toast stays through the retry, which
// passes it on for its outcome to replace.
export const showError = (
  error: AppError,
  retry: (toastId: string) => void,
  { prefix = "", replaces = null, dailyLimit = false }: { prefix?: string; replaces?: string | null; dailyLimit?: boolean } = {},
) => {
  const id: string = toast.error(prefix + toMessage(error), {
    action: retryable(error, dailyLimit) ? { label: "Retry", onClick: () => retry(id) } : undefined,
    replaces,
  });
  return id;
};
