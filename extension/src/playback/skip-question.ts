// The viewer's own short jumps forward (the site's keys, buttons or seek bar) and the skip question: did they skip
// something sexual? Asked at the first jump, extended in place by the jumps that follow on, and cut back by a jump
// back while it's still asked.

// Every site's skip buttons and keys jump 10 s: shorter is a nudge on the seek bar, longer is skimming, not
// skipping a scene.
const JUMP_MIN_S = 5;
const JUMP_MAX_S = 30;
// A jump this soon after the last landing goes on with the same skip: the scene may have run on.
const FOLLOW_ON_S = 3;
// The viewer jumps once they've noticed the scene: a skip starts this long before the first jump, for their
// reaction time.
export const REACTION_S = 0.75;

// What's reported (`start`–`end`), and the seconds the viewer's jumps add up to (`jumped`: two presses of 10 s are
// 20 s), which the toast counts.
export type Skip = { start: number; end: number; jumped: number };

// A jump `from` → `to` in content time: the skip it makes (from REACTION_S before `from`), joined to `skip` when
// it starts where that one landed (give or take the seconds played since). Null when it doesn't count, which
// ends any skip.
export const joinJump = (skip: Skip | null, from: number, to: number): Skip | null => {
  if (to - from < JUMP_MIN_S || to - from > JUMP_MAX_S) return null;
  const followsOn = skip && from >= skip.end - 1 && from <= skip.end + FOLLOW_ON_S + 1;
  return followsOn
    ? { ...skip, end: to, jumped: skip.jumped + (to - from) }
    : { start: Math.max(0, from - REACTION_S), end: to, jumped: to - from };
};

// A jump back to `to`: inside the stretch, the viewer overshot, so it ends where they landed; before it, they're
// watching all of it again (null); after it, nothing changes.
export const jumpBack = (skip: Skip, to: number): Skip | null => {
  if (to >= skip.end) return skip;
  const first = skip.start + REACTION_S;
  return to <= first ? null : { start: skip.start, end: to, jumped: Math.min(skip.jumped, to - first) };
};

// A skip question, which grows with the jumps that follow on. `open`: still on screen and unanswered, the only time a
// jump back changes it.
export type SkipAsk = { extend: (skip: Skip) => void; close: () => void; open: () => boolean };

// Asks about a skip at its first jump, if `canAsk` allows it; each jump that follows on extends the same question
// (`extending`: one is already open for this skip).
export const createSkipWatch = ({ ask, canAsk }: { ask: (skip: Skip) => SkipAsk; canAsk: (skip: Skip, extending: boolean) => boolean }) => {
  let skip: Skip | null = null;
  let asked: SkipAsk | null = null;
  return {
    jump: (from: number, to: number) => {
      if (to < from && skip && asked?.open()) {
        const back = jumpBack(skip, to);
        if (back === skip) return;
        if (back) {
          skip = back;
          asked.extend(back);
        } else {
          asked.close();
          skip = null;
          asked = null;
        }
        return;
      }
      const next = joinJump(skip, from, to);
      const before = skip;
      const followsOn = !!next && !!before && next.start === before.start;
      skip = next;
      if (!next) return void (asked = null);
      if (!followsOn) return void (asked = canAsk(next, false) ? ask(next) : null);
      if (!asked) return;
      // Checked on the new ground only: what came before may be the viewer's own report of it by now. Over a
      // scene already known, say, the question no longer applies.
      if (canAsk({ start: Math.max(from, before.end), end: to, jumped: to - from }, true)) asked.extend(next);
      else {
        asked.close();
        asked = null;
      }
    },
    stop: () => {
      skip = null;
      asked = null;
    },
    close: () => {
      asked?.close();
      skip = null;
      asked = null;
    },
    asking: () => !!asked?.open(),
  };
};
