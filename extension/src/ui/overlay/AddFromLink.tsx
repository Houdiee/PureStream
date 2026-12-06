import { useRef, useState } from "react";
import type { SceneStore } from "../../scenes/scene-store";
import { SEVERITY_LABELS, plural, type Severity } from "../../model";
import { appliesTo, decodeShare, describeContext, ShareErr, type Share } from "../../share/link";
import { toMessage } from "../../error";
import { CONTROL, CONTROL_PRIMARY, CONTROL_SECONDARY, SEVERITY_DOT } from "../shared/theme";
import { toast } from "../../toast";

// A share link pasted in the scene manager, in place of its sharing line: once read, what it holds and whether it's
// for what's playing, then a button that makes its scenes the viewer's "Just me" set here, in place of everyone's.
// Added while watching, so a link for another title or episode is caught before anything is saved.
export const AddFromLink = ({ scenes, onClose }: { scenes: SceneStore; onClose: () => void }) => {
  const [text, setText] = useState("");
  // Undefined while there's nothing (or it's being read), null for a broken link.
  const [share, setShare] = useState<Share | null | undefined>(undefined);
  // Decoding is asynchronous: only the latest text's result counts.
  const latest = useRef("");

  const paste = (value: string) => {
    setText(value);
    setShare(undefined);
    latest.current = value;
    const link = value.trim();
    if (!link) return;
    // The whole link or only what follows its `#`.
    const settle = (result: Share | null) => latest.current === value && setShare(result);
    void decodeShare(link.includes("#") ? link.slice(link.indexOf("#")) : link).match(settle, () => settle(null));
  };

  const cancel = (
    <button onClick={onClose} className={CONTROL_SECONDARY}>
      Cancel
    </button>
  );

  // A link with scenes in it: the field gives way to what it holds. Adding an empty one would only turn every scene off.
  if (share && share.scenes.length > 0) {
    const matches = appliesTo(share.context, scenes.context);
    const use = () => {
      scenes.addLink(share.scenes);
      toast.success("Using the scenes from the link");
      onClose();
    };
    // One row, the paste field's height, so swapping the field for it doesn't move anything; a warning gets a line
    // of its own under it, so the row never grows.
    return (
      <div className="flex shrink-0 flex-col gap-1.5 text-xs">
        <div className="flex items-center gap-3">
          <span className="flex min-w-0 flex-1 items-center gap-3">
            <span className="font-medium whitespace-nowrap text-white">{plural(share.scenes.length, "scene")}</span>
            <span className="flex gap-2.5 whitespace-nowrap text-white/75 tabular-nums">
              {([3, 2, 1] as Severity[]).map((severity) => {
                const n = share.scenes.filter((s) => s.severity === severity).length;
                return n ? (
                  <span key={severity} className="flex items-center gap-1">
                    <span className={`size-2 rounded-full ${SEVERITY_DOT[severity]}`} />
                    {n}
                    <span className="sr-only"> {SEVERITY_LABELS[severity].label.toLowerCase()}</span>
                  </span>
                ) : null;
              })}
            </span>
          </span>
          <div className="flex shrink-0 gap-2">
            {cancel}
            <button onClick={use} className={CONTROL_PRIMARY}>
              {matches ? "Use these scenes" : "Use anyway"}
            </button>
          </div>
        </div>
        {!matches && <span className="text-2xs text-amber-300">This link is for {describeContext(share.context)}</span>}
      </div>
    );
  }

  return (
    <div className="flex shrink-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          spellCheck={false}
          value={text}
          onChange={(e) => paste(e.target.value)}
          placeholder="Paste a share link"
          aria-label="Share link"
          className={`${CONTROL} min-w-0 flex-1 bg-white/[0.07] px-2.5 text-white outline-none placeholder:text-white/40 focus:ring-1 focus:ring-white/25`}
        />
        {cancel}
      </div>
      {share === null && <span className="text-2xs text-red-300">{toMessage(ShareErr.Invalid())}</span>}
      {share && <span className="text-2xs text-white/75">This link has no scenes in it</span>}
    </div>
  );
};
