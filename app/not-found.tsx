/**
 * Shown when the address names no vacancy: `notFound()` in the detail page, or
 * a URL that matches no route at all.
 */
export default function NotFound() {
  return (
    <main className="shell">
      <div className="empty">
        <h2>Вакансия не найдена</h2>
        <p>
          Такой записи в базе нет: возможно, ссылка устарела или номер набран с
          ошибкой. В списке есть всё, что собрано на сегодня.
        </p>
        <p>
          <a href="/">← ко всем вакансиям</a>
        </p>
      </div>
    </main>
  );
}
