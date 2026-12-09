import { formatSyncMoment, pluralVacancies } from "@/lib/format";
import { getDatabase } from "@/lib/db";
import { buildListPage } from "@/lib/list-page";

import { VacancyCard } from "./_components/vacancy-card";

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
  const page = buildListPage(getDatabase(), params.tab, now);

  return (
    <main className="shell">
      <header className="page-head">
        <div>
          <h1>Вакансии Бобруйска</h1>
          <p className="page-sub">локальный трекер · {pluralVacancies(page.total)} в базе</p>
        </div>
        <p className="sync-stamp">
          {page.lastCompletedAt === null
            ? "ещё не собирали"
            : `сверено ${formatSyncMoment(page.lastCompletedAt, now)}`}
        </p>
      </header>

      {page.failure !== null ? (
        <div className="notice notice-error" role="alert">
          <strong>Последний сбор не удался.</strong> {page.failure.error}
          {page.failure.finishedAt === null
            ? null
            : ` (${formatSyncMoment(page.failure.finishedAt, now)})`}{" "}
          <span className="notice-hint">
            Повторите: <code>npm run sync</code>
          </span>
        </div>
      ) : null}

      {page.currentRun !== null ? (
        <p className="notice">
          Сейчас идёт сбор: {page.currentRun.pagesDone} из{" "}
          {page.currentRun.pagesTotal ?? "?"} страниц, найдено {page.currentRun.found}.
        </p>
      ) : null}

      <nav className="tabs" aria-label="Вкладки">
        {page.tabs.map((tab) => {
          const active = tab.tab === page.tab;
          return (
            <a
              key={tab.tab}
              className={active ? "tab is-active" : "tab"}
              href={`/?tab=${tab.tab}`}
              aria-current={active ? "page" : undefined}
            >
              {tab.label}
              <span className="tab-count">{tab.count}</span>
            </a>
          );
        })}
      </nav>

      {page.vacancies.length === 0 ? (
        <div className="empty">
          <h2>Здесь пока пусто</h2>
          <p>
            Вакансий в этой вкладке нет. Если база ещё не наполнялась, запустите сбор
            командой <code>npm run sync</code> — список появится после него.
          </p>
        </div>
      ) : (
        <section className="cards" aria-label="Вакансии">
          {page.vacancies.map((vacancy) => (
            <VacancyCard key={vacancy.id} vacancy={vacancy} now={now} tab={page.tab} />
          ))}
        </section>
      )}
    </main>
  );
}
