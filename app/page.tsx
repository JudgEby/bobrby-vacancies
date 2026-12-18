import { buildListPage } from "@/core/use-cases/list-page";
import { tabHref } from "@/lib/list-page";
import { getRepositories } from "@/lib/repositories";
import { tagFilterHref, type ListFilters } from "@/lib/search";
import { EMPTY_TAG_FILTER, isTagFilterActive } from "@/lib/tag-filter";

import { SearchBox } from "./_components/search-box";
import { TagFilterBar } from "./_components/tag-filter-bar";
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
  const page = await buildListPage(
    getRepositories(),
    params.tab,
    now,
    params.shown,
    params.q,
    params.tags,
    params.tagsMode,
  );

  const filters: ListFilters = { tab: page.tab, query: page.query, filter: page.filter };
  const tagsActive = isTagFilterActive(page.filter);
  const untagged = page.filter.mode === "untagged";
  const tagNames = page.tagBar
    .filter((tag) => page.filter.ids.includes(tag.id))
    .map((tag) => tag.name)
    .join(", ");
  const narrowed = page.query !== null || tagsActive;
  // A tab with no vacancies at all keeps its own empty screen: claiming that
  // every vacancy of it is already tagged would describe rows that do not exist.
  const filterExplained = narrowed && !(untagged && page.tabCount === 0);

  // The mode's own words: the untagged chip filters on its own, and «любой из
  // них» is not quite «с тэгами», so the sentence says which one is on.
  const tagsWord =
    page.filter.mode === "none"
      ? "без выбранных тэгов"
      : page.filter.mode === "any"
        ? "с любым из тэгов"
        : "с тэгами";

  // One sentence for the result line, so the punctuation never depends on which
  // filters are on.
  const sentence = untagged
    ? page.query === null
      ? `Найдено ${page.matchCount} без тэгов`
      : `Найдено ${page.matchCount} по запросу «${page.query}» без тэгов`
    : tagsActive
      ? page.query === null
        ? `Найдено ${page.matchCount} ${tagsWord}: ${tagNames}`
        : `Найдено ${page.matchCount} по запросу «${page.query}» ${tagsWord}: ${tagNames}`
      : `Найдено ${page.matchCount} по запросу «${page.query}»`;

  return (
    <main className="shell">
      {/* The name is a link in the sidebar; the page itself must still open with a heading. */}
      <h1 className="sr-only">Вакансии Бобруйска</h1>

      <SearchBox initialQuery={page.query ?? ""} tab={page.tab} filter={page.filter} />

      {!narrowed || page.vacancies.length === 0 ? null : (
        <p className="search-result">
          {sentence} ·{" "}
          {page.query === null ? null : (
            <>
              <a className="search-clear" href={tabHref(page.tab)}>
                Сбросить поиск
              </a>
              {tagsActive ? " · " : null}
            </>
          )}
          {tagsActive ? (
            <a className="search-clear" href={tagFilterHref(filters, EMPTY_TAG_FILTER)}>
              Сбросить тэги
            </a>
          ) : null}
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

      <TagFilterBar
        tags={page.tagBar}
        untaggedCount={page.untaggedCount}
        filter={page.filter}
        filters={filters}
      />

      {page.recentActions.length === 0 ? null : (
        <UndoPanel chips={page.recentActions} now={now} />
      )}

      {page.vacancies.length === 0 ? (
        <div className="empty">
          {filterExplained ? (
            <>
              {page.query === null ? (
                untagged ? (
                  <>
                    <h2>Все вакансии этой вкладки уже с тэгами</h2>
                    <p>Снимите тэги с части вакансий или откройте другую вкладку.</p>
                  </>
                ) : (
                  <>
                    <h2>
                      {page.filter.mode === "none"
                        ? `Все вакансии этой вкладки несут хотя бы один из тэгов: ${tagNames}`
                        : "С этими тэгами ничего не нашлось"}
                    </h2>
                    <p>
                      {page.filter.mode === "none"
                        ? "Снимите эти тэги с части вакансий или выберите другой."
                        : `В этой вкладке нет вакансий ${tagsWord}: ${tagNames}.`}
                    </p>
                  </>
                )
              ) : untagged ? (
                <>
                  <h2>По запросу «{page.query}» без тэгов ничего не нашлось</h2>
                  <p>В этой вкладке нет вакансий без тэгов с таким словом.</p>
                </>
              ) : (
                <>
                  <h2>
                    По запросу «{page.query}»{tagsActive ? ` ${tagsWord}: ${tagNames}` : ""} ничего
                    не нашлось
                  </h2>
                  <p>
                    {tagsActive
                      ? `В этой вкладке нет вакансий с таким словом и ${tagsWord}: ${tagNames}.`
                      : "В этой вкладке нет вакансий с таким словом."}
                  </p>
                </>
              )}
              <p className="empty-resets">
                {page.query === null ? null : (
                  <a href={tabHref(page.tab)}>Сбросить поиск</a>
                )}
                {page.query !== null && tagsActive ? " · " : null}
                {tagsActive ? (
                  <a href={tagFilterHref(filters, EMPTY_TAG_FILTER)}>Сбросить тэги</a>
                ) : null}
              </p>
              {page.tab === "all" || page.query === null ? null : (
                <p>
                  <a href={tabHref("all", page.query)}>Поискать во вкладке «Все»</a>
                </p>
              )}
            </>
          ) : page.sync.current !== null ? (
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
