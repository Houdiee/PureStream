import { netflixPlaybackStateScript, netflixSeekScript } from "./netflix";
import { disneyplusPlayerScript } from "./disneyplus";
import { hbomaxPlayerScript } from "./hbomax";
import { paramountplusPlayerScript } from "./paramountplus";
import { appletvStreamScript } from "./appletv";
import { forceHoverScript } from "./platform";
import {
  APPLETV_STREAM,
  DISNEYPLUS_PLAYER,
  FORCE_HOVER,
  HBOMAX_PLAYER,
  NETFLIX_PLAYBACK_STATE,
  NETFLIX_SEEK,
  PARAMOUNTPLUS_PLAYER,
} from "../messaging";

// Every MAIN-world script by message type: the background runs it in the sender's tab (toMainWorld), and
// waits for one that returns a promise.
export const mainWorldScripts = {
  [NETFLIX_SEEK]: netflixSeekScript,
  [NETFLIX_PLAYBACK_STATE]: netflixPlaybackStateScript,
  [DISNEYPLUS_PLAYER]: disneyplusPlayerScript,
  [HBOMAX_PLAYER]: hbomaxPlayerScript,
  [PARAMOUNTPLUS_PLAYER]: paramountplusPlayerScript,
  [APPLETV_STREAM]: appletvStreamScript,
  [FORCE_HOVER]: forceHoverScript,
};
export type MainWorldScripts = typeof mainWorldScripts;
