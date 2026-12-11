/**
 * The start-failure dialog is read by a person who does not know what a stack
 * trace is. The full text still goes to the terminal; the dialog gets the
 * error line and a short explanation.
 */
export function shortenDiagnostics(text: string, maxLines = 8): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const errorAt = lines.findIndex((line) => /Error:|Cannot find module/.test(line));
  const start = errorAt >= 0 ? errorAt : Math.max(0, lines.length - maxLines);
  return lines.slice(start, start + maxLines).join("\n");
}

const SILENT_TIMEOUT = "the local server did not answer";

/** What the error dialog shows: a plain sentence, then the reason when known. */
export function startupDetail(text: string): string {
  if (text.trim() === "" || text.includes(SILENT_TIMEOUT)) {
    return (
      "Сервер программы не запустился.\n\n" +
      "Проверьте, что папка программы распакована целиком, и нажмите «Повторить»."
    );
  }
  return `Сервер программы не запустился.\n\n${shortenDiagnostics(text)}`;
}
