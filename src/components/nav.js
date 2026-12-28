"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  ["/read", "The wall"],
  ["/#explore", "Explore"],
  ["/about", "About"],
  ["/write", "Leave a note"],
];

export default function Nav() {
  const pathname = usePathname();

  // The desk is a different room; it carries its own header.
  if (pathname?.startsWith("/admin")) return null;

  return (
    <header className="gl-nav">
      <Link href="/" className="gl-logo">▚ GRID LORE<small>BY CROWDGRID</small></Link>
      {/* keyed by path so the mobile menu closes after navigating */}
      <details key={pathname} className="gl-menu">
        <summary>Menu</summary>
        <nav>{LINKS.map(([href, label]) => <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>{label}</Link>)}</nav>
      </details>
      <nav className="gl-links">{LINKS.map(([href, label]) => <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>{label}</Link>)}</nav>
    </header>
  );
}
