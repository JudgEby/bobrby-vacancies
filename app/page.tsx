import { buildListPage } from "@/core/use-cases/list-page";
import { getRepositories } from "@/lib/repositories";

import { ListScreen } from "./_components/list-screen";

/**
 * The list is read from SQLite on every request: a crawl runs in another
 * process, so a cached page would show yesterday's vacancies until a restart.
 */
export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const now = new Date();
  const page = await buildListPage(
    getRepositories(),
    params.tab,
    now,
    params.shown,
    params.q,
    params.tags,
    params.tagsMode,
  );
  return <ListScreen page={page} now={now} />;
}
