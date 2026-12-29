import Link from "next/link";
import { moodOf } from "@/lib/moods";
import { getWall } from "@/lib/confessions";
import { since } from "@/lib/format";

export const revalidate = 300;

export default async function HomePage() {
  let notes = [];
  try {
    notes = await getWall();
  } catch (error) {
    if (process.env.NEXT_PHASE !== "phase-production-build") throw error;
    console.error("Home could not reach the wall:", error);
  }

  return (
    <main className="scroll-surface">
      <div className="gl-home">
      <section className="gl-hero">
        <h1>GRID<br />LORE.</h1>
        <h2>THE INTERNET HAS A LOT TO SAY.</h2>
        <p>A little corner of the internet for everything you never thought anyone would want to hear.</p>
        <div><Link href="/read" className="btn">[ Enter the grid ]</Link><Link href="/write" className="btn btn-ghost">[ Leave a note ]</Link></div>
      </section>
      <section id="explore">
        <h3>The grid is talking.</h3>
        {notes.length === 0 && <p>No notes yet. <Link href="/write">Leave the first one.</Link></p>}
        <div className="gl-feature">
          {notes.slice(0, 6).map((n) => (
            <Link key={n.id} href={`/read?note=${n.id}`} className="gl-win">
              <span className="gl-bar">{moodOf(n.mood).label}<i>_ □ ×</i></span>
              <span className="gl-text">{n.preview}</span>
              <span className="gl-meta">{n.author}, {since(n.createdAt)}</span>
            </Link>
          ))}
        </div>
      </section>
      <section>
        <h3>Everyone has something to say.</h3>
        <p>Leave a note without an account, find a story, discover the unexpected. Notes are reviewed before they appear.</p>
      </section>
      </div>
    </main>
  );
}
