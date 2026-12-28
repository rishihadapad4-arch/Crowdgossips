import { Inter, Press_Start_2P, Space_Mono } from "next/font/google";
import { siteUrl } from "@/lib/site";
import Nav from "@/components/nav";
import "./globals.css";
import "./grid.css";

const body = Inter({ subsets: ["latin"], variable: "--font-geist" });
const mono = Space_Mono({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-instrument" });
const pixel = Press_Start_2P({ subsets: ["latin"], weight: "400", variable: "--font-pixel" });

export const metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "GRID LORE",
    template: "%s | GRID LORE",
  },
  description:
    "The internet has a lot to say. Leave a note. Find a story. Discover the unexpected.",
  openGraph: {
    title: "GRID LORE",
    description:
      "The internet has a lot to say. Leave a note. Find a story. Discover the unexpected.",
    type: "website",
    siteName: "GRID LORE",
  },
  twitter: {
    card: "summary_large_image",
    title: "GRID LORE",
    description:
      "The internet has a lot to say. Leave a note. Find a story. Discover the unexpected.",
  },
};

export const viewport = {
  themeColor: "#080808",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${body.variable} ${mono.variable} ${pixel.variable}`}>
      <body>
        <Nav />
        {children}
      </body>
    </html>
  );
}
