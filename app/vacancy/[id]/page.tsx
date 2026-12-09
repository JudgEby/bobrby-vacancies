import { notFound } from "next/navigation";

import { VacancyDetail } from "@/app/_components/vacancy-detail";
import { getDatabase } from "@/lib/db";
import { buildDetailPage } from "@/lib/detail-page";

/** The database changes under a running server, so this page is never cached. */
export const dynamic = "force-dynamic";

export default async function VacancyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const now = new Date();
  const page = buildDetailPage(getDatabase(), id, now);
  if (page === null) notFound();

  return (
    <main className="shell">
      <VacancyDetail vacancy={page.vacancy} contacts={page.contacts} now={now} />
    </main>
  );
}
