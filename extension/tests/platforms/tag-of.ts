import type { Result } from "neverthrow";
import type { Listing } from "../../src/model";
import type { PlatformError } from "../../src/platforms/platform";

// What a read came to: the listing's kind, or the error's tag.
export const tagOf = (result: Result<Listing, PlatformError>) => (result.isErr() ? result.error.tag : result.value.kind);
