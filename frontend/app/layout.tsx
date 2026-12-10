import type { Metadata, Viewport } from "next";
import { Public_Sans, Source_Serif_4, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";

// UI text: a plain, highly legible public-sector sans.
const uiFont = Public_Sans({
  variable: "--font-ui",
  subsets: ["latin"],
  display: "swap",
});

// Document text: client documents read as documents, so they get a book serif.
const docFont = Source_Serif_4({
  variable: "--font-doc",
  subsets: ["latin"],
  display: "swap",
});

// Placeholder tokens such as [PERSON 1]: monospaced so they read as machine tokens, not prose.
const tokenFont = IBM_Plex_Mono({
  variable: "--font-token",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Project Legal: private AI for client documents",
  description:
    "Mask personal data in client documents, check it before it leaves the firm, and restore AI answers in your browser.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#1e3a5f",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en-GB"
      className={`${uiFont.variable} ${docFont.variable} ${tokenFont.variable} h-full antialiased`}
    >
      <body className="min-h-full">{children}</body>
    </html>
  );
}
