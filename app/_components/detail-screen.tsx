import type { DetailPageContact, DetailPageState } from "@/core/use-cases/detail-page";

import { VacancyDetail } from "./vacancy-detail";

/** The detail screen inside the shared frame; both shells render this tree. */
export function DetailScreen({
  page,
  contacts,
  now,
  backHref,
}: {
  page: DetailPageState;
  contacts: DetailPageContact[];
  now: Date;
  backHref: string;
}) {
  return (
    <main className="shell">
      <VacancyDetail
        vacancy={page.vacancy}
        contacts={contacts}
        now={now}
        backHref={backHref}
      />
    </main>
  );
}
