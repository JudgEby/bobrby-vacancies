/**
 * The page the desktop window shows while the local Next.js server starts.
 *
 * It is one self-contained HTML document: no script, no link and no other
 * external resource, so it paints the moment the window exists. The colours
 * match `app/globals.css` (`--paper`, `--ink`, `--muted`, `--accent`) and the
 * badge matches the letter of `app/icon.svg`.
 */
export const SPLASH_TITLE = "Вакансии Бобруйска";

export function splashHtml(): string {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${SPLASH_TITLE}</title>
<style>
  html, body { height: 100%; }
  body {
    margin: 0;
    display: grid;
    place-items: center;
    background: #fbf8f2;
    color: #1c1a17;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    line-height: 1.5;
  }
  main { display: grid; justify-items: center; gap: 0.9rem; padding: 2rem; text-align: center; }
  .badge {
    width: 72px;
    height: 72px;
    border-radius: 16px;
    background: #6d28d9;
    color: #ffffff;
    display: grid;
    place-items: center;
    font-family: Georgia, "Times New Roman", serif;
    font-size: 2.4rem;
    font-weight: 700;
  }
  h1 {
    margin: 0;
    font-family: Georgia, "Times New Roman", serif;
    font-size: 1.6rem;
    font-weight: 600;
  }
  .status { display: flex; align-items: center; gap: 0.55rem; color: #6b6357; font-size: 0.95rem; }
  .spinner {
    width: 16px;
    height: 16px;
    border: 2px solid #ddd6c9;
    border-top-color: #2f6f4f;
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
</style>
</head>
<body>
<main>
  <div class="badge" aria-hidden="true">Б</div>
  <h1>${SPLASH_TITLE}</h1>
  <div class="status" role="status"><span class="spinner" aria-hidden="true"></span>Загружаем…</div>
</main>
</body>
</html>
`;
}

/** The same page as a data URL the window can load directly. */
export function splashUrl(): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(splashHtml())}`;
}
