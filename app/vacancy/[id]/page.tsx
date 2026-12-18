import { notFound } from "next/navigation";

import { DetailScreen } from "@/app/_components/detail-screen";
import { buildDetailPage } from "@/core/use-cases/detail-page";
import { getRepositories } from "@/lib/repositories";
import { detailBackHref } from "@/lib/search";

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
  const raw = await searchParams;
  const now = new Date();
  const page = await buildDetailPage(getRepositories(), id, now);
  if (page === null) notFound();

  return (
    <DetailScreen page={page} contacts={page.contacts} now={now} backHref={detailBackHref(raw)} />
  );
}
