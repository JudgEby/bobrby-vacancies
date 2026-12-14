import { getDatabase } from "@/lib/db";
import { buildListPage, tabHref } from "@/lib/list-page";

import { SearchBox } from "./_components/search-box";
import { UndoPanel } from "./_components/undo-panel";
import { VacancyFeed } from "./_components/vacancy-feed";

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
  const db = getDatabase();
  const page = buildListPage(
    db,
    params.tab,
    now,
    params.shown,
    params.q,
    params.tags,
    params.tagsMode,
  );

  return (
    <main className="shell">
      {/* The name is a link in the sidebar; the page itself must still open with a heading. */}
      <h1 className="sr-only">Вакансии Бобруйска</h1>

      <SearchBox initialQuery={page.query ?? ""} tab={page.tab} filter={page.filter} />

      {page.query === null || page.vacancies.length === 0 ? null : (
        <p className="search-result">
          Найдено {page.matchCount} по запросу «{page.query}» ·{" "}
          <a className="search-clear" href={tabHref(page.tab)}>
            Сбросить
          </a>
        </p>
      )}

      <nav className="tabs" aria-label="Вкладки">
        {page.tabs.map((tab) => {
          const active = tab.tab === page.tab;
          return (
            <a
              key={tab.tab}
              className={active ? "tab is-active" : "tab"}
              href={tabHref(tab.tab, page.query)}
              aria-current={active ? "page" : undefined}
            >
              {tab.label}
              <span className="tab-count">{tab.count}</span>
            </a>
          );
        })}
      </nav>

      {page.recentActions.length === 0 ? null : (
        <UndoPanel chips={page.recentActions} now={now} />
      )}

      {page.vacancies.length === 0 ? (
        <div className="empty">
          {page.query === null ? (
            page.sync.current !== null ? (
              <>
                <h2>Идёт сбор вакансий</h2>
                <p>
                  Программа читает объявления с bobr.by. Это занимает несколько минут, и
                  вакансии появляются здесь по мере сбора — за прогрессом следите в блоке
                  сбора слева.
                </p>
              </>
            ) : page.sync.last?.status === "failed" ? (
              <>
                <h2>Собрать вакансии не удалось</h2>
                <p>
                  {page.sync.last.error ?? "Проверьте подключение к интернету."} Нажмите
                  «Обновить» в блоке сбора, чтобы попробовать снова.
                </p>
              </>
            ) : (
              <>
                <h2>Здесь пока пусто</h2>
                <p>
                  Вакансий в этой вкладке нет. Если база ещё не наполнялась, первый сбор
                  начнётся сам — за прогрессом следите в блоке сбора. Если не начался,
                  нажмите «Обновить».
                </p>
              </>
            )
          ) : (
            <>
              <h2>По запросу «{page.query}» ничего не нашлось</h2>
              <p>В этой вкладке нет вакансий с таким словом.</p>
              {page.tab === "all" ? null : (
                <p>
                  <a href={tabHref("all", page.query)}>Поискать во вкладке «Все»</a>
                </p>
              )}
            </>
          )}
        </div>
      ) : (
        <VacancyFeed
          initialItems={page.vacancies}
          initialTotal={page.matchCount ?? page.tabCount}
          tab={page.tab}
          query={page.query}
          filter={page.filter}
          now={now}
        />
      )}
    </main>
  );
}
