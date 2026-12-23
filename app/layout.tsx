import type { Metadata } from "next";

import { buildSidebar } from "@/core/use-cases/sidebar";
import { getRepositories } from "@/lib/repositories";
import { scaleFactor, TEXT_SCALE_PROPERTY } from "@/lib/text-scale";

import { Sidebar } from "./_components/sidebar";
import { NextRuntimeProvider } from "./next-runtime";
import "./globals.css";

export const metadata: Metadata = {
  title: "Вакансии Бобруйска",
  description: "Локальный трекер вакансий с bobr.by",
};

/**
 * The database is read on every request, so the saved text size arrives with
 * the first byte of HTML: the 404 page included, and without a flash of the
 * default size before the client picks it up. The sidebar is part of the frame
 * for the same reason: its count and its crawl state are never cached.
 */
export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const now = new Date();
  const sidebar = await buildSidebar(getRepositories(), now);
  const textScale = scaleFactor(sidebar.textScalePercent);
  // A CSS custom property has no place in React's typed style object.
  const style = { [TEXT_SCALE_PROPERTY]: textScale } as React.CSSProperties;

  return (
    <html lang="ru" data-theme={sidebar.theme} style={style}>
      <body>
        <NextRuntimeProvider>
          <div className="frame">
            <Sidebar
              total={sidebar.total}
              sync={sidebar.sync}
              textScalePercent={sidebar.textScalePercent}
              theme={sidebar.theme}
              serverNow={now.toISOString()}
              tags={sidebar.tags}
            />
            <div className="frame-main">{children}</div>
          </div>
        </NextRuntimeProvider>
      </body>
    </html>
  );
}
