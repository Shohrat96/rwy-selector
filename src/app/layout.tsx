import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Runway Selector",
  description: "Best runway for an aerodrome from its runways, METAR/TAF and NOTAMs",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
