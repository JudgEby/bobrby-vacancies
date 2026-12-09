import { notFound } from "next/navigation";

import { VacancyDetail } from "@/app/_components/vacancy-detail";
import { getDatabase } from "@/lib/db";
import { buildDetailPage } from "@/lib/detail-page";
import { resolveTab } from "@/lib/list-page";

/** The database changes under a running server, so this page is never cached. */
export const dynamic = "force-dynamic";

export default async function VacancyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { from } = await searchParams;
  const now = new Date();
  const page = buildDetailPage(getDatabase(), id, now);
  if (page === null) notFound();

  // `?from=` is the tab the card was opened from: an unknown value, like a
  // missing one, goes back to «Все» rather than to a page with nothing on it.
  const tab = resolveTab(from);
  const backHref = tab === "all" ? "/" : `/?tab=${tab}`;

  return (
    <main className="shell">
      <VacancyDetail
        vacancy={page.vacancy}
        contacts={page.contacts}
        now={now}
        backHref={backHref}
      />
    </main>
  );
}
