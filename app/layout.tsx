import type { Metadata } from "next";

import { getDatabase } from "@/lib/db";
import { getTextScalePercent } from "@/lib/settings";
import { scaleFactor, TEXT_SCALE_PROPERTY } from "@/lib/text-scale";

import "./globals.css";

export const metadata: Metadata = {
  title: "Вакансии Бобруйска",
  description: "Локальный трекер вакансий с bobr.by",
};

/**
 * The database is read on every request, so the saved text size arrives with
 * the first byte of HTML: the 404 page included, and without a flash of the
 * default size before the client picks it up.
 */
export const dynamic = "force-dynamic";

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const textScale = scaleFactor(getTextScalePercent(getDatabase()));
  // A CSS custom property has no place in React's typed style object.
  const style = { [TEXT_SCALE_PROPERTY]: textScale } as React.CSSProperties;

  return (
    <html lang="ru" style={style}>
      <body>{children}</body>
    </html>
  );
}
