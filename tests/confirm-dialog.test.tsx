import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ConfirmDialog } from "../app/_components/confirm-dialog";

function render(open: boolean): string {
  return renderToStaticMarkup(
    <ConfirmDialog
      open={open}
      title="Не интересно?"
      text="12 вакансий получат метку «не интересно»."
      confirmLabel="Не интересно"
      onConfirm={() => {}}
      onClose={() => {}}
    />,
  );
}

describe("ConfirmDialog", () => {
  it("renders a closed dialog with its question, its sentence and its buttons", () => {
    const html = render(false);
    expect(html).toContain("<dialog");
    expect(html).not.toContain("<dialog open");
    expect(html).toContain("Не интересно?");
    expect(html).toContain("12 вакансий получат метку");
    expect(html).toContain("Не интересно");
    expect(html).toContain("Отмена");
  });

  it("keeps an explicit cancel label when the caller has one", () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        open={false}
        title="Отменить действие?"
        text="Ответил · Продавец — вернётся как было."
        confirmLabel="Отменить действие"
        cancelLabel="Закрыть"
        onConfirm={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toContain("Закрыть");
    expect(html).not.toContain("Отмена");
  });

  it("never shows the native open attribute, so the dialog is opened by script", () => {
    expect(render(true)).not.toContain("<dialog open");
  });

  it("gives each dialog on the page its own heading id", () => {
    const html = renderToStaticMarkup(
      <div>
        <ConfirmDialog open={false} title="Не интересно?" text="12 вакансий." confirmLabel="Да" onConfirm={() => {}} onClose={() => {}} />
        <ConfirmDialog open={false} title="Отменить действие?" text="Продавец." confirmLabel="Да" onConfirm={() => {}} onClose={() => {}} />
      </div>,
    );
    const ids = [...html.matchAll(/aria-labelledby="([^"]+)"/g)].map((match) => match[1]);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });
});
