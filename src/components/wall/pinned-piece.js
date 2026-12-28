"use client";

import Image from "next/image";
import { moodOf } from "@/lib/moods";
import { formatWhen } from "@/lib/format";

const PETAL_RENDER_WIDTH = 150;

/**
 * One piece of paper on the wall. Rendered as a button so the whole card is a
 * single, keyboard-reachable target. `data-piece` lets the wall resolve a tap
 * back to this note — the click event itself is unreliable while the wall holds
 * pointer capture for dragging.
 */
export default function PinnedPiece({ cell, onOpen, canFocus }) {
  const { piece } = cell;

  if (piece.kind === "petal") {
    return (
      <span className="petal" aria-hidden="true">
        {/* Sized to how it actually renders, so Next serves a ~150px WebP
            rather than the full-size PNG. */}
        <Image
          src={piece.data.src}
          alt=""
          width={PETAL_RENDER_WIDTH}
          height={Math.round((PETAL_RENDER_WIDTH * piece.data.h) / piece.data.w)}
          draggable={false}
        />
      </span>
    );
  }

  const mood = moodOf(piece.data.mood);
  const common = {
    type: "button",
    tabIndex: canFocus ? 0 : -1,
    "aria-hidden": canFocus ? undefined : true,
    "data-piece": cell.key,
    onClick: () => onOpen(piece),
    style: { "--mood": mood.color },
  };

  const note = piece.data;
  return (
    <button {...common} className="paper-piece gl-win" aria-label={`Open note: ${note.title}`}>
      <span className="gl-bar">{mood.label}<i>_ □ ×</i></span>
      <span className="gl-text">{note.preview}</span>
      <span className="gl-meta">{note.author}, {formatWhen(note.createdAt)}</span>
    </button>
  );
}
