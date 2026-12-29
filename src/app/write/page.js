import AmbientWall from "@/components/ambient-wall";
import Compose from "@/components/compose";
import { getWall } from "@/lib/confessions";

export const revalidate = 300;
// Covers the submit action and the moderation it starts afterwards.
export const maxDuration = 30;

export const metadata = {
  title: "Write",
  description:
    "Leave a note on the grid, anonymously or under a pseudonym.",
};

export default async function WritePage() {
  let notes = [];
  try {
    notes = await getWall();
  } catch (error) {
    console.error("Write page could not reach the wall:", error);
  }

  return (
    <main className="scroll-surface relative flex flex-col items-center px-4 pt-20 pb-8 sm:px-6">
      <AmbientWall notes={notes} count={7} className="opacity-60" />
      <Compose />
    </main>
  );
}
