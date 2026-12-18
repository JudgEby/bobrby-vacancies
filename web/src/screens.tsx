export function LoadingScreen() {
  return (
    <main className="shell">
      <div className="empty">
        <h2>Загружаю…</h2>
      </div>
    </main>
  );
}

export function ScreenError({
  text,
  onRetry,
}: {
  text: string;
  onRetry: () => void;
}) {
  return (
    <main className="shell">
      <div className="empty">
        <h2>{text}</h2>
        <p>Проверьте, что программа запущена, и попробуйте ещё раз.</p>
        <p>
          <button type="button" className="sync-button" onClick={onRetry}>
            Повторить
          </button>
        </p>
      </div>
    </main>
  );
}
