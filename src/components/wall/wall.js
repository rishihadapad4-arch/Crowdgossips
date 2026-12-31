"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { checkApproved } from "@/lib/reconcile";
import {
  DEPTHS,
  buildWallLayout,
  cameraFor,
  cellPosition,
  collectVisible,
  easeInOutQuint,
  layerTransform,
  nearestCopy,
} from "@/lib/wall-layout";
import { Caret, Cross, Glass, Sprig } from "@/components/marks";
import { MOODS, moodOf } from "@/lib/moods";
import PinnedPiece from "./pinned-piece";
import Reader from "./reader";

/* Tuning. Everything about how the wall feels lives in these numbers. */
const FRICTION = 0.935; // how quickly a throw runs out of road
const MIN_VELOCITY = 0.02; // below this the wall is considered still
const DRAG_SLOP = 6; // px of movement before a drag stops being a tap
const IDLE_AFTER = 6500; // ms of stillness before the wall starts drifting
const DRIFT_SPEED = 0.22; // px per frame of that drift
const RECOMPUTE_DISTANCE = 130; // world px of travel before re-culling
const FLIGHT_MS = 950;
const MAX_TILT = 0.55; // degrees the plane leans at full speed

/*
  There is no zoom. The scale is derived from the viewport and left alone — a
  fixed scale keeps every note crisp, keeps the whole plane on the compositor,
  and means dragging never triggers a re-raster.
*/
const REFERENCE_WIDTH = 1500;
const MIN_SCALE = 0.66;
const MAX_SCALE = 1;

function scaleFor(width) {
  if (width <= 600) return 0.92; // phones: keep note text readable
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, width / REFERENCE_WIDTH));
}

/* useLayoutEffect has nothing to do during SSR, and React says so loudly. */
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/* One shared array: a new default each render would rebuild and re-centre the wall. */
const NO_PETALS = [];

export default function Wall({ notes: initialNotes, petals = NO_PETALS }) {
  const [category, setCategory] = useState("");
  const [added, setAdded] = useState([]); // approved after this page was built
  const [removed, setRemoved] = useState(() => new Set()); // taken down since
  const loaded = useMemo(
    () => [...added.filter((a) => !initialNotes.some((n) => n.id === a.id)), ...initialNotes],
    [added, initialNotes]
  );
  const notes = useMemo(() => loaded.filter((n) => !removed.has(n.id)), [loaded, removed]);
  // The layout keeps removed notes' places, so the other cards don't move.
  const arranged = useMemo(() => loaded.filter((n) => !category || n.mood === category), [loaded, category]);
  const shown = useMemo(() => arranged.filter((n) => !removed.has(n.id)), [arranged, removed]);
  const removedRef = useRef(removed);
  useEffect(() => {
    removedRef.current = removed;
  }, [removed]);
  const [compact, setCompact] = useState(false);
  const [cursor, setCursor] = useState(0); // position in `shown`, 0 = newest
  const [jump, setJump] = useState(0);
  const jumpTo = useRef(null);
  const [status, setStatus] = useState("");
  const pieces = useMemo(() => {
    const built = [];
    let petalIndex = 0;
    arranged.forEach((note, index) => {
      built.push({ kind: "note", id: String(note.id), data: note });
      if (petals.length && (index + 1) % 7 === 0) {
        const petal = petals[petalIndex++ % petals.length];
        built.push({ kind: "petal", id: `${petal.id}-${index}`, data: petal });
      }
    });
    return built;
  }, [arranged, petals]);

  const layout = useMemo(() => buildWallLayout(pieces, { compact }), [pieces, compact]);

  const wallRef = useRef(null);
  const glowRef = useRef(null);
  const layerRefs = useRef([]);
  const searchRef = useRef(null);

  const camera = useRef({ x: layout.tileW / 2, y: layout.tileH / 2, z: 1 });
  const velocity = useRef({ x: 0, y: 0 });
  const viewport = useRef({ w: 1440, h: 900 });
  const drag = useRef({ active: false, moved: 0, lastX: 0, lastY: 0 });
  const swallowClicksUntil = useRef(0);
  const flight = useRef(null);
  const lastTouch = useRef(0);
  const lastCull = useRef({ x: Infinity, y: Infinity, z: 1 });
  const layoutRef = useRef(layout);
  const calm = useRef(false);
  const tilt = useRef(0);
  const dragLean = useRef(0);

  const [bands, setBands] = useState(() => [[], [], []]);
  const [reading, setReading] = useState(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [matchIndex, setMatchIndex] = useState(0);
  const [moved, setMoved] = useState(false);

  /* Shared links: /read?note=12 opens that note. */
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("note");
    if (!id) return;
    const open = (data) => setReading({ kind: "note", id: String(data.id), data });
    const found = notes.find((n) => String(n.id) === id);
    if (found) return open(found);
    // Older than the wall's window: ask the server (approved notes only).
    fetch(`/api/confessions?id=${encodeURIComponent(id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((note) => note && open(note))
      .catch(() => {});
  }, [notes]);

  const surprise = () => {
    const n = shown[Math.floor(Math.random() * shown.length)];
    if (n) setReading({ kind: "note", id: String(n.id), data: n });
  };

  /* ---------------------------------------------------------------- search */

  const matchList = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return null;
    return layout.cells.filter((cell) => {
      if (removed.has(cell.piece.data?.id)) return false;
      if (cell.piece.kind === "petal") return false;
      const d = cell.piece.data;
      const haystack = `${d.title ?? ""} ${d.text ?? ""} ${d.author ?? ""} ${
        moodOf(d.mood).label
      }`;
      return haystack.toLowerCase().includes(term);
    });
  }, [query, layout, removed]);

  const matchKeys = useMemo(
    () => (matchList ? new Set(matchList.map((cell) => cell.key)) : null),
    [matchList]
  );

  /* ------------------------------------------------------------ the engine */

  const cull = useCallback((force = false) => {
    const cam = camera.current;
    const last = lastCull.current;
    if (
      !force &&
      Math.abs(cam.x - last.x) < RECOMPUTE_DISTANCE &&
      Math.abs(cam.y - last.y) < RECOMPUTE_DISTANCE &&
      cam.z === last.z
    ) {
      return;
    }
    lastCull.current = { ...cam };
    setBands(
      DEPTHS.map((_, index) => collectVisible(layoutRef.current, index, cam, viewport.current))
    );
  }, []);

  const paint = useCallback(() => {
    const cam = camera.current;
    for (let i = 0; i < 3; i += 1) {
      const node = layerRefs.current[i];
      if (node) node.style.transform = layerTransform(i, cam, viewport.current, tilt.current);
    }
  }, []);

  /* Place the layers before the browser paints, so nothing ever flashes at its
     raw world coordinates while waiting for the first frame. */
  useIsomorphicLayoutEffect(paint);

  useEffect(() => {
    let frame = 0;
    let previous = performance.now();

    const tick = (now) => {
      const dt = Math.min(50, now - previous) / 16.6667;
      previous = now;
      const cam = camera.current;

      if (flight.current) {
        const { from, to, start } = flight.current;
        const t = Math.min(1, (now - start) / FLIGHT_MS);
        const e = easeInOutQuint(t);
        cam.x = from.x + (to.x - from.x) * e;
        cam.y = from.y + (to.y - from.y) * e;
        if (t >= 1) flight.current = null;
      } else if (!drag.current.active) {
        const vel = velocity.current;
        if (Math.abs(vel.x) > MIN_VELOCITY || Math.abs(vel.y) > MIN_VELOCITY) {
          cam.x += vel.x * dt;
          cam.y += vel.y * dt;
          const decay = Math.pow(FRICTION, dt);
          vel.x *= decay;
          vel.y *= decay;
        } else if (!calm.current && viewport.current.w > 600 && now - lastTouch.current > IDLE_AFTER) {
          // Nobody is touching it. Let the wall breathe on its own.
          const phase = now * 0.00007;
          cam.x += Math.cos(phase) * DRIFT_SPEED * dt;
          cam.y += Math.sin(phase * 0.73) * DRIFT_SPEED * 0.7 * dt;
        }
      }

      // Paper has weight: the plane leans a little into fast sideways movement
      // and eases back to level once things settle.
      if (calm.current) {
        tilt.current = 0;
      } else {
        const lean = drag.current.active ? dragLean.current : velocity.current.x;
        const target = Math.max(-1, Math.min(1, lean / 46)) * MAX_TILT;
        tilt.current += (target - tilt.current) * Math.min(1, 0.09 * dt);
        if (!drag.current.active) dragLean.current *= Math.pow(0.86, dt);
      }

      paint();
      cull();
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [cull, paint]);

  /* Keep the camera pointed at the middle of the tile when the wall changes. */
  useEffect(() => {
    layoutRef.current = layout;
    // Open on the newest note rather than the middle of empty space.
    const first = layout.cells.find((c) => c.piece.kind !== "petal" && !removedRef.current.has(c.piece.data.id));
    const home = first
      ? cameraFor(first.depth, cellPosition(layout, first, 0, 0), camera.current.z)
      : { x: layout.tileW / 2, y: layout.tileH / 2 };
    camera.current.x = home.x;
    camera.current.y = home.y;
    velocity.current = { x: 0, y: 0 };
    flight.current = null;
    lastCull.current = { x: Infinity, y: Infinity, z: 1 };
    cull(true);
  }, [layout, cull]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 600px)");
    const sync = () => setCompact(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  /* Somebody who asked for less motion gets a wall that only moves when they
     move it. */
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      calm.current = media.matches;
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const node = wallRef.current;
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      viewport.current = { w: rect.width, h: rect.height };
      // The scale is a function of the viewport and nothing else.
      camera.current.z = scaleFor(rect.width);
      cull(true);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [cull]);

  /* ------------------------------------------------------------- movement */

  const wake = () => {
    lastTouch.current = performance.now();
    flight.current = null;
  };

  const flyTo = useCallback((target) => {
    if (calm.current) {
      camera.current.x = target.x;
      camera.current.y = target.y;
      velocity.current = { x: 0, y: 0 };
      return;
    }
    flight.current = {
      from: { ...camera.current },
      to: target,
      start: performance.now(),
    };
    velocity.current = { x: 0, y: 0 };
  }, []);

  const onPointerDown = (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    if (!event.isPrimary) return;
    wake();
    drag.current.active = true;
    drag.current.moved = 0;
    drag.current.lastX = event.clientX;
    drag.current.lastY = event.clientY;
    velocity.current = { x: 0, y: 0 };
    wallRef.current?.setAttribute("data-dragging", "true");
    wallRef.current?.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event) => {
    if (glowRef.current) {
      glowRef.current.style.transform = `translate3d(${event.clientX}px, ${event.clientY}px, 0)`;
      wallRef.current?.setAttribute("data-pointer", "true");
    }
    if (!drag.current.active || !event.isPrimary) return;
    wake();

    const cam = camera.current;
    const dx = event.clientX - drag.current.lastX;
    const dy = event.clientY - drag.current.lastY;
    drag.current.lastX = event.clientX;
    drag.current.lastY = event.clientY;
    drag.current.moved += Math.abs(dx) + Math.abs(dy);

    cam.x -= dx / cam.z;
    cam.y -= dy / cam.z;
    // Blend into the running velocity so a throw feels weighted, not twitchy.
    velocity.current.x = velocity.current.x * 0.6 + (-dx / cam.z) * 0.4;
    velocity.current.y = velocity.current.y * 0.6 + (-dy / cam.z) * 0.4;
    dragLean.current = dragLean.current * 0.7 + (-dx / cam.z) * 0.3;
    if (!moved && drag.current.moved > 40) setMoved(true);
  };

  /**
   * The wall holds pointer capture while you drag, and a captured pointer sends
   * its `click` to the capturing element rather than the button that was
   * pressed — so a tap is resolved here, from what is actually under the
   * pointer when it lifts.
   */
  const openAt = (clientX, clientY) => {
    const target = document.elementFromPoint(clientX, clientY)?.closest?.("[data-piece]");
    const key = target?.dataset?.piece;
    if (!key) return;
    const cell = layoutRef.current.cells.find((c) => c.key === key);
    if (!cell || cell.piece.kind === "petal") return;
    // Keyboard still opens through onClick; don't let that fire twice.
    swallowClicksUntil.current = performance.now() + 400;
    setReading(cell.piece);
  };

  const endPointer = (event) => {
    if (!drag.current.active) return;
    const tapped = drag.current.moved <= DRAG_SLOP;
    drag.current.active = false;
    wallRef.current?.removeAttribute("data-dragging");
    if (tapped && event.type === "pointerup") {
      openAt(event.clientX, event.clientY);
    } else if (!tapped) {
      // A throw shouldn't also open whatever was under the finger.
      swallowClicksUntil.current = performance.now() + 300;
    }
    lastTouch.current = performance.now();
  };

  useEffect(() => {
    const node = wallRef.current;
    if (!node) return;
    const onWheel = (event) => {
      // No zoom — a wheel or trackpad gesture only ever pans.
      event.preventDefault();
      wake();
      const cam = camera.current;
      const step = event.deltaMode === 1 ? 18 : 1;
      cam.x += (event.deltaX * step) / cam.z;
      cam.y += (event.deltaY * step) / cam.z;
      velocity.current = { x: 0, y: 0 };
      if (!moved) setMoved(true);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [moved]);

  /* -------------------------------------------------------- note to note */

  // Declared after the re-centre effect, so a jump wins when the layout changes.
  useEffect(() => {
    const id = jumpTo.current;
    const cell = id && layout.cells.find((c) => c.piece.kind === "note" && c.piece.id === id);
    if (!cell) return;
    jumpTo.current = null;
    lastTouch.current = performance.now();
    const copy = nearestCopy(layout, cell, camera.current);
    flyTo(cameraFor(cell.depth, copy, camera.current.z));
  }, [jump, layout, flyTo]);

  const goTo = (note, index) => {
    jumpTo.current = String(note.id);
    setCursor(index);
    setJump((n) => n + 1);
    setMoved(true);
    setStatus("");
  };

  const step = (by) => {
    const index = Math.min(shown.length - 1, Math.max(0, cursor + by));
    if (shown[index]) goTo(shown[index], index);
  };

  const latestRun = useRef(0);
  const showLatest = async () => {
    const run = ++latestRun.current;
    setStatus("Looking…");
    const remote = await fetch("/api/confessions?limit=1", { cache: "no-store" })
      .then(async (res) => (res.ok ? (await res.json()).data[0] : undefined))
      .catch(() => undefined);
    // Checked AFTER that reply, and including it: it may have been taken down since.
    const ids = loaded.map((n) => n.id);
    if (remote && !ids.includes(remote.id)) ids.push(remote.id);
    const check = await checkApproved(ids);
    // A later press has taken over; this answer may be out of date.
    if (run !== latestRun.current) return;

    // Only an answered batch changes anything; a re-approved note comes back.
    const gone = new Set([...removed, ...check.gone]);
    for (const id of check.approved) gone.delete(id);
    setRemoved(gone);
    // A new note joins the wall only once its approval is confirmed.
    const confirmed = remote && check.approved.has(remote.id);
    if (confirmed && !loaded.some((n) => n.id === remote.id)) setAdded((old) => [remote, ...old]);

    // Otherwise go to the newest note already on the wall.
    const latest = confirmed ? remote : loaded.find((n) => !gone.has(n.id));
    if (!latest) return setStatus("No notes yet");
    setCategory("");
    setQuery("");
    setSearchOpen(false);
    goTo(latest, 0);
  };

  /* ------------------------------------------------------------- searching */

  const goToMatch = useCallback(
    (index) => {
      const list = matchList;
      if (!list?.length) return;
      const wrapped = ((index % list.length) + list.length) % list.length;
      const cell = list[wrapped];
      const copy = nearestCopy(layoutRef.current, cell, camera.current);
      const target = cameraFor(cell.depth, copy, camera.current.z);
      setMatchIndex(wrapped);
      flyTo({ x: target.x, y: target.y });
      setMoved(true);
    },
    [matchList, flyTo]
  );

  /* Stop typing for a beat and the wall walks you to the first match. */
  useEffect(() => {
    if (!matchList?.length) return undefined;
    const timer = setTimeout(() => goToMatch(0), 700);
    return () => clearTimeout(timer);
  }, [matchList, goToMatch]);

  const closeSearch = useCallback(() => {
    setQuery("");
    setMatchIndex(0);
    setSearchOpen(false);
  }, []);

  /* ------------------------------------------------------------- keyboard */

  useEffect(() => {
    const onKey = (event) => {
      const tag = document.activeElement?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA";

      if (event.key === "/" && !typing) {
        event.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchRef.current?.focus());
        return;
      }
      if (event.key === "Escape" && !reading) {
        if (query) setQuery("");
        else setSearchOpen(false);
        return;
      }
      if (typing || reading) return;

      const cam = camera.current;
      const step = 150 / cam.z;
      const moves = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      if (moves[event.key]) {
        event.preventDefault();
        wake();
        flyTo({ x: cam.x + moves[event.key][0], y: cam.y + moves[event.key][1] });
        setMoved(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flyTo, query, reading]);

  /* ---------------------------------------------------------------- render */

  const openPiece = (piece) => {
    if (performance.now() < swallowClicksUntil.current) return;
    setReading(piece);
  };

  const hasWall = shown.length > 0;
  const matchCount = matchList?.length ?? 0;

  return (
    <>
      <div
        ref={wallRef}
        className="wall"
        data-reading={reading ? "true" : undefined}
        role="application"
        aria-label="The wall. Drag to move around it, or use the arrow keys."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={(event) => {
          endPointer(event);
          wallRef.current?.removeAttribute("data-pointer");
        }}
      >
        <div ref={glowRef} className="wall-glow" aria-hidden="true" />
        <div className="wall-stage">
          {DEPTHS.map((depth, index) => (
            <div
              key={depth.id}
              ref={(node) => {
                layerRefs.current[index] = node;
              }}
              className="wall-layer"
              style={{ "--depth-opacity": depth.opacity }}
            >
              {bands[index].map((item) => {
                if (removed.has(item.cell.piece.data?.id)) return null;
                const decorative = item.cell.piece.kind === "petal";
                const hit = matchKeys && !decorative ? matchKeys.has(item.cell.key) : null;
                return (
                  <div
                    key={item.id}
                    className="wall-item"
                    data-muted={hit === false ? "true" : undefined}
                    data-hit={hit === true ? "true" : undefined}
                    data-current={!matchKeys && item.cell.piece.id === String(shown[cursor]?.id) ? "true" : undefined}
                    style={{
                      left: `${item.x}px`,
                      top: `${item.y}px`,
                      width: `${item.cell.width}px`,
                      "--rot": `${item.rotation}deg`,
                      "--focus": item.focus.toFixed(3),
                      "--enter": `${item.cell.enter}ms`,
                    }}
                  >
                    <div
                      className="wall-drift"
                      style={{
                        "--drift": `${item.cell.drift}s`,
                        "--drift-delay": `${item.cell.driftDelay}s`,
                      }}
                    >
                      <div className="wall-fade">
                        <PinnedPiece
                          cell={item.cell}
                          onOpen={openPiece}
                          canFocus={item.tile[0] === 0 && item.tile[1] === 0 && index === 1}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="wall-scrim wall-scrim-bottom" aria-hidden="true" />

      {!hasWall && (
        <div className="wall-empty">
          <div className="wall-empty-inner rise">
            <Sprig size={64} className="mx-auto text-[var(--rose)] opacity-45" />
            <h2 className="display mt-6 text-[clamp(1.6rem,1.2rem+1.6vw,2.4rem)]">
              {category ? "Nothing in this category yet." : "The wall is empty."}
            </h2>
            <p className="mt-3 text-sm text-[var(--ink-3)]">
              {category ? "Try another category." : "Nobody has left anything here yet. Somebody has to go first."}
            </p>
            <Link href="/write" className="btn mt-7">
              Write the first one
            </Link>
          </div>
        </div>
      )}

      {notes.length > 0 && !reading && (
        <div className="gl-filters">
          <button onClick={surprise}>⚄ Random</button>
          {[{ id: "", label: "All" }, ...MOODS].map((m) => (
            <button key={m.id} aria-pressed={category === m.id} onClick={() => { setCategory(m.id); setCursor(0); setStatus(""); }}>{m.label}</button>
          ))}
        </div>
      )}

      {!reading && (
        <nav className="gl-stepper" aria-label="Browse notes">
          <button className="gl-latest" onClick={showLatest}>★ Latest Note</button>
          <button onClick={() => step(-1)} disabled={cursor <= 0} aria-label="Newer note">‹</button>
          <span role="status">{status || (shown.length ? `${Math.min(cursor, shown.length - 1) + 1}/${shown.length}` : "0 notes")}</span>
          <button onClick={() => step(1)} disabled={cursor >= shown.length - 1} aria-label="Older note">›</button>
          <button onClick={() => shown[cursor] && setReading({ kind: "note", id: String(shown[cursor].id), data: shown[cursor] })} disabled={!shown[cursor]}>Open</button>
        </nav>
      )}

      {hasWall && (
        <div className="wall-dock" data-hidden={reading ? "true" : undefined}>
          <button
            className="dock-btn"
            onClick={() => {
              if (searchOpen) {
                closeSearch();
              } else {
                setSearchOpen(true);
                requestAnimationFrame(() => searchRef.current?.focus());
              }
            }}
            data-active={searchOpen ? "true" : undefined}
            aria-label={searchOpen ? "Close search" : "Search the wall"}
          >
            {searchOpen ? <Cross /> : <Glass />}
          </button>

          <input
            ref={searchRef}
            className="dock-search"
            data-open={searchOpen ? "true" : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setMatchIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                goToMatch(matchIndex + (event.shiftKey ? -1 : 1));
              }
            }}
            placeholder="search notes…"
            aria-label="Search the wall"
            tabIndex={searchOpen ? 0 : -1}
          />

          {matchList && (
            <span className="dock-count" role="status">
              {matchCount === 0 ? "nothing" : `${matchIndex + 1} / ${matchCount}`}
            </span>
          )}

          {matchCount > 1 && (
            <>
              <button
                className="dock-btn"
                onClick={() => goToMatch(matchIndex - 1)}
                aria-label="Previous result"
              >
                <Caret direction="left" />
              </button>
              <button
                className="dock-btn"
                onClick={() => goToMatch(matchIndex + 1)}
                aria-label="Next result"
              >
                <Caret direction="right" />
              </button>
            </>
          )}

          <span className="dock-sep" />

          <Link className="dock-btn" href="/write">
            <span className="text-[0.6875rem] tracking-[0.16em] uppercase">Write</span>
          </Link>
        </div>
      )}

      {hasWall && (
        <p className="wall-hint" data-gone={moved || reading ? "true" : undefined}>
          drag anywhere
        </p>
      )}

      {reading && <Reader
        related={notes.filter((n) => n.mood === reading.data.mood && n.id !== reading.data.id).slice(0, 3)}
        onPick={(n) => setReading({ kind: "note", id: String(n.id), data: n })}
        piece={reading} onClose={() => setReading(null)} />}
    </>
  );
}
