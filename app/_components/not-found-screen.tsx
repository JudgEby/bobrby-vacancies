import { AppLink } from "@/app/_ui/app-link";

/**
 * Shown when the address names no vacancy: the detail screen's missing row,
 * or a URL that matches no route at all.
 */
export function NotFoundScreen() {
  return (
    <main className="shell">
      <div className="empty">
        <h1>Вакансия не найдена</h1>
        <p>
          Такой записи в базе нет: возможно, ссылка устарела или номер набран с
          ошибкой. В списке есть всё, что собрано на сегодня.
        </p>
        <p>
          <AppLink href="/">← ко всем вакансиям</AppLink>
        </p>
      </div>
    </main>
  );
}
