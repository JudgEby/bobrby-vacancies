import { notFound } from "next/navigation";

import { VacancyDetail } from "@/app/_components/vacancy-detail";
import { getDatabase } from "@/lib/db";
import { buildDetailPage } from "@/lib/detail-page";
import { resolveTab, tabHref } from "@/lib/list-page";
import { parseSearchQuery } from "@/lib/search";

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
  const { from, q } = await searchParams;
  const now = new Date();
  const db = getDatabase();
  const page = buildDetailPage(db, id, now);
  if (page === null) notFound();

  // `?from=` is the tab the card was opened from and `?q=` its search: an
  // unknown tab, like a missing one, goes back to the default tab rather than
  // to a page with nothing on it.
  const backHref = tabHref(resolveTab(from), parseSearchQuery(q));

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
