"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Arrow, Feather, Seal } from "@/components/marks";
import { MOODS } from "@/lib/moods";
import { submitConfession } from "@/lib/actions";

const EMPTY = { ok: false, message: "", field: null, id: null };

/**
 * "Write another" needs a genuinely clean slate — including the action state,
 * which has no reset of its own — so the sheet is remounted by key.
 */
export default function Compose() {
  const [round, setRound] = useState(0);
  return <Sheet key={round} onAgain={() => setRound((n) => n + 1)} />;
}

function Sheet({ onAgain }) {
  const [state, formAction, pending] = useActionState(submitConfession, EMPTY);
  const [text, setText] = useState("");
  // Controlled, because React resets uncontrolled fields after a failed submit.
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  // Same key on a retry, so a double send stores one note.
  const [key, setKey] = useState("");
  useEffect(() => setKey(crypto.randomUUID()), [state.ok]);
  const [mood, setMood] = useState("thought");
  const [preview, setPreview] = useState(false);
  const LIMIT = mood === "story" ? 4000 : 500;
  const [folded, setFolded] = useState(false);
  const textRef = useRef(null);

  /* On success the note folds away first, then the page changes underneath it. */
  useEffect(() => {
    if (!state.ok) return undefined;
    const timer = setTimeout(() => setFolded(true), 900);
    return () => clearTimeout(timer);
  }, [state.ok]);

  if (state.ok && folded) {
    return (
      <div className="relative z-10 max-w-[30rem] text-center settle">
        <Seal size={46} className="mx-auto text-[var(--rose)] opacity-55" />
        <h1 className="display mt-7 text-[clamp(1.9rem,1.4rem+2.4vw,3rem)]">
          It&apos;s out of your hands.
        </h1>
        <p className="mt-4 text-[0.95rem] leading-relaxed text-[var(--ink-2)]">
          {state.message}
        </p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link href="/read" className="btn">
            Walk the wall
            <Arrow />
          </Link>
          <button type="button" className="btn btn-ghost" onClick={onAgain}>
            Write another
          </button>
        </div>
      </div>
    );
  }

  const over = text.length > LIMIT;

  return (
    <form
      action={formAction}
      className={`compose ${state.ok ? "letgo" : ""}`}
      aria-busy={pending}
    >
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="eyebrow">Don’t overthink it. Just leave it here.</p>
          <h1 className="display mt-2 text-[clamp(1.5rem,1.2rem+1.5vw,2.2rem)]">
            What’s on your mind?
          </h1>
        </div>
        <Feather size={22} className="mt-1 shrink-0 text-[var(--rose)] opacity-45" />
      </div>

      <hr className="rule my-5" />

      <input type="hidden" name="submissionKey" value={key} />
      <input name="title" value={title} onChange={(e) => setTitle(e.target.value)} className="sign-field" maxLength={90} placeholder="Title (optional)" aria-label="Title" />
      <label htmlFor="text" className="sr-only">
        Your note
      </label>
      <textarea
        id="text"
        ref={textRef}
        name="text"
        className="compose-text ruled"
        value={text}
        maxLength={4000}
        onChange={(event) => setText(event.target.value)}
        placeholder="Leave a note… Don’t include names, numbers or addresses."
        rows={7}
      />

      <input type="hidden" name="mood" value={mood} />
      <input
        className="honeypot"
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
      />

      <div className="mt-5 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[0.6875rem] uppercase tracking-[0.18em] text-[var(--ink-3)]">
          category
        </span>
        {MOODS.map((option) => (
          <button
            key={option.id}
            type="button"
            className="chip"
            style={{ "--chip": option.color }}
            aria-pressed={mood === option.id}
            onClick={() => setMood(option.id)}
          >
            <span className="chip-dot" />
            {option.label}
          </button>
        ))}
      </div>

      <hr className="rule my-5" />

      <div className="flex flex-wrap items-end justify-between gap-5">
        <div className="min-w-[10rem] flex-1">
          <label
            htmlFor="author"
            className="block text-[0.6875rem] uppercase tracking-[0.18em] text-[var(--ink-3)]"
          >
            pseudonym (leave blank to be anonymous)
          </label>
          <input
            id="author"
            name="author"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            className="sign-field mt-1"
            placeholder="Anonymous"
            maxLength={40}
            autoComplete="off"
          />
        </div>

        <div className="flex items-center gap-4">
          <span
            className="text-[0.6875rem] tabular-nums tracking-[0.12em] text-[var(--ink-3)] transition-opacity duration-500"
            style={{ color: over ? "#D7FF00" : undefined }}
          >
            {text.length} / {LIMIT}
          </span>
          <button type="button" className="btn btn-ghost" onClick={() => setPreview(!preview)}>Preview</button>
          <button type="submit" className="btn" disabled={pending || text.trim().length < 4 || over}>
            {pending ? "Sending…" : "Send note"}
          </button>
        </div>
      </div>

      {preview && <div className="gl-win"><span className="gl-bar">Preview</span><span className="gl-text">{text || "Nothing written yet."}</span></div>}

      {state.message && !state.ok && (
        <p className="notice mt-3" role="alert">
          {state.message}
        </p>
      )}
    </form>
  );
}
