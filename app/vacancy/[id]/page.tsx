import { notFound } from "next/navigation";

import { VacancyDetail } from "@/app/_components/vacancy-detail";
import { buildDetailPage } from "@/core/use-cases/detail-page";
import { resolveTab } from "@/lib/list-page";
import { getRepositories } from "@/lib/repositories";
import { parseSearchQuery, searchHref } from "@/lib/search";
import { parseTagFilter } from "@/lib/tag-filter";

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
  const { from, q, tags, tagsMode } = await searchParams;
  const now = new Date();
  const page = await buildDetailPage(getRepositories(), id, now);
  if (page === null) notFound();

  // `?from=` is the tab the card was opened from, `?q=` its search and `?tags=`
  // the filter it was shown under: an unknown tab, like a missing one, goes back
  // to the default tab rather than to a page with nothing on it.
  const backHref = searchHref({
    tab: resolveTab(from),
    query: parseSearchQuery(q),
    filter: parseTagFilter(tags, tagsMode),
  });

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
