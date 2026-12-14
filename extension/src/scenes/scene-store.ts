import { MAX_OWN_REPORTS, type OwnReports, type Range, type Severity, type ViewingContext, toRange } from "../model";
import { countsFor } from "./segment";
import { savePersonalReports, type PersonalReports } from "./personal-reports";
import {
  initialState,
  segmentsOf,
  rowsOf,
  overrideSeverity,
  setFiltered,
  remove,
  undoRemove,
  makePersonal,
  revert,
  upvote,
  personalOf,
  withPersonal,
  addLink,
  removeLink,
  downvote,
  type SceneState,
  type Edit,
} from "./scene-rules";
import { toBackground } from "../messaging";
import { showError } from "../error";
import { toast } from "../toast";
import { createLogger } from "../logger";
import { createStore } from "../store";

const log = createLogger("scene-store");

// Reports come in bursts (a prompt answer, then a correction), so a save waits for the last one.
const SAVE_DELAY_MS = 1000;

// The episode's scenes: holds the current state, applies each edit and saves what changed (shared to
// the API, personal to the browser).
export const createSceneStore = (context: ViewingContext, community: Range[], own: OwnReports, personalReports: PersonalReports) => {
  let state = initialState(community, own, personalReports);
  // What applies, recomputed and replaced after every change.
  const effective = createStore(segmentsOf(state));

  // Each save is sent at once, so one made as the page closes isn't left waiting here; the background runs them in
  // turn, so older reports never land after newer ones. A failed save stays pending and goes out with the next
  // change or flush.
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  let saving = Promise.resolve(true);
  // The "Couldn't save" toast: a later failure replaces it, a success closes it.
  let failedToast: string | null = null;
  // The viewer's data was deleted: nothing here is saved again, shared or personal.
  let discarded = false;
  const save = (): Promise<boolean> => {
    if (discarded) return saving;
    clearTimeout(saveTimer);
    saveTimer = undefined;
    pending = false;
    const snapshot: OwnReports = { upvotes: state.shared.upvotes.map(toRange), downvotes: [...state.shared.downvotes] };
    const sent = toBackground("PUT_REPORTS", { context, reports: snapshot });
    saving = saving.then(() =>
      sent.match(
        () => {
          if (failedToast) toast.close(failedToast);
          failedToast = null;
          return true;
        },
        (error) => {
          log.error("saving reports failed", { error });
          failedToast = showError(error, () => void save(), {
            prefix: "Couldn't save your reports. ",
            replaces: failedToast,
            dailyLimit: true,
          });
          pending = true;
          return false;
        },
      ),
    );
    return saving;
  };

  // Whether the edit was made: one that would take the viewer's shared reports past the API's limit isn't.
  const apply = ({ state: next, changed }: Edit): boolean => {
    if (discarded) return false;
    if (!changed.shared && !changed.personal) return true;
    const shared = (s: SceneState) => s.shared.upvotes.length + s.shared.downvotes.length;
    if (changed.shared && shared(next) > MAX_OWN_REPORTS && shared(next) > shared(state)) {
      toast.warn("That's the most scenes one person can report here");
      return false;
    }
    state = next;
    effective.set(segmentsOf(state));
    if (changed.personal) {
      void savePersonalReports(context, personalOf(state)).orTee((cause) => {
        log.error("saving the Just me changes failed", { cause });
        toast.error("Couldn't save your Just me changes in this browser");
      });
    }
    if (changed.shared) {
      pending = true;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, SAVE_DELAY_MS);
    }
    return true;
  };

  return {
    context,
    subscribe: effective.subscribe,
    segments: effective.get,
    rows: () => rowsOf(state),
    // What a share link carries: the scenes filtered here for the viewer, at the severity they apply (community
    // ones only while Community reports is on), so the recipient filters the title as the viewer does.
    shareable: (config: { communityReportsEnabled: boolean }): Range[] =>
      segmentsOf(state)
        .filter(countsFor(config))
        .map(toRange)
        .sort((a, b) => a.start - b.start || a.severity - b.severity),
    linked: () => state.link !== null,
    addLink: (scenes: Range[]) => apply(addLink(state, scenes)),
    // Returns the set it replaced, for Undo (restorePersonal).
    removeLink: (): PersonalReports => {
      const before = personalOf(state);
      apply(removeLink(state));
      return before;
    },
    restorePersonal: (reports: PersonalReports) => apply(withPersonal(state, reports)),
    overrideSeverity: (key: string, severity: Severity | null) => apply(overrideSeverity(state, key, severity)),
    setFiltered: (key: string, filtered: boolean) => apply(setFiltered(state, key, filtered)),
    remove: (key: string) => apply(remove(state, key)),
    undoRemove: (key: string) => apply(undoRemove(state, key)),
    makePersonal: (key: string): string | null => {
      const edit = makePersonal(state, key);
      apply(edit);
      return edit.key;
    },
    revert: (key: string) => apply(revert(state, key)),
    // Whether it was made (see apply).
    upvote: (segment: Range, options?: { replaces?: { key: string }; personal?: boolean }) => apply(upvote(state, segment, options)),
    downvote: (segment: Range) => apply(downvote(state, segment)),
    // "Delete my data": drops what isn't saved yet, and saves nothing from here on.
    discard: () => {
      discarded = true;
      clearTimeout(saveTimer);
      pending = false;
    },
    // Saves a pending change now; resolves to whether everything so far was saved.
    flush: (): Promise<boolean> => (pending ? save() : saving),
  };
};

export type SceneStore = ReturnType<typeof createSceneStore>;
