import type { Metadata, Viewport } from "next";
import { Mukta } from "next/font/google";
import "./globals.css";

// Drawn for Devanagari and Latin together, so Hinglish sentences look like one script.
const mukta = Mukta({
  variable: "--font-mukta",
  subsets: ["devanagari", "latin"],
  weight: ["400", "500", "600"],
});

const description = "बोलकर शिकायत दर्ज करें। File a civic complaint by speaking, in your own language.";

export const metadata: Metadata = {
  // Vercel sets this; chat apps need the preview picture as a full address.
  metadataBase: new URL(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "localhost:3000"}`),
  title: "सुनवाई · Sunwai",
  description,
  openGraph: { title: "सुनवाई · Sunwai", description },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4f4f1",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="hi" className={`${mukta.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
