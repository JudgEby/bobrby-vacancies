import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import AboutPage from "../app/about/page";

const SUPPORT_URL = "https://judgeby.github.io/info-static/bobrby-vacancies/";

function render(): string {
  return renderToStaticMarkup(<AboutPage />);
}

afterEach(() => {
  delete process.env.NEXT_PUBLIC_APP_VERSION;
});

describe("AboutPage", () => {
  it("opens with the way back to the vacancies and a heading", () => {
    const html = render();

    const backAt = html.indexOf('href="/"');
    const headingAt = html.indexOf("<h1");
    expect(backAt).toBeGreaterThan(-1);
    expect(headingAt).toBeGreaterThan(backAt);
    expect(html).toContain("← К вакансиям");
    expect(html).toContain("<h1>О программе</h1>");
  });

  it("says what the program is and that it adds what the source site lacks", () => {
    const html = render();

    expect(html).toContain("небольшая программа для поиска работы");
    expect(html).toContain("собирает объявления с сайта bobr.by");
    expect(html).toContain("создана, чтобы добавить возможности, которых нет на исходном сайте");
    expect(html).toContain("метки и заметки");
  });

  it("walks a beginner through the main jobs step by step", () => {
    const html = render();

    for (const phrase of [
      "Соберите вакансии",
      "Нажмите «Обновить»",
      "Без метки",
      "В избранное",
      "Ответил",
      "Не интересно",
      "Отменить",
      "заметк",
      "тэг",
      "поиск",
      "распозна",
      "картинк",
      "УНП",
      "Скрывайте неинтересных работодателей",
      "и вакансии скрытых вами работодателей",
    ]) {
      expect(html).toContain(phrase);
    }
  });

  it("explains how to pick many vacancies and mark them all at once", () => {
    const html = render();

    expect(html).toContain("галочк");
    expect(html).toContain("правую кнопку мыши");
    expect(html).toContain("провести");
    expect(html).toContain("Внизу окна");
    expect(html).toContain("«В избранное», «В Ответил», «Не интересно», «Снять метку» и «Снять выделение»");
    expect(html).toContain("сразу на все выделенные");
  });

  it("points to the text size setting and says where the data lives", () => {
    const html = render();

    expect(html).toContain("Размер текста");
    expect(html).toContain("«Настройках»");
    expect(html).toContain("Только на вашем компьютере");
    expect(html).toContain("data");
    expect(html).toContain("переустановке");
  });

  it("links to the support page in a new tab", () => {
    const html = render();

    expect(html).toMatch(
      new RegExp(
        `<a[^>]*href="${SUPPORT_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*target="_blank"[^>]*rel="noreferrer"[^>]*>Поблагодарить и связаться</a>`,
      ),
    );
    expect(html).toContain('title="Откроется в браузере"');
  });

  it("shows the program version as plain text, not a link", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "9.9.9";

    const html = render();

    const start = html.indexOf('class="about-version"');
    const versionLine = html.slice(start, html.indexOf("</p>", start) + 4);
    expect(versionLine).toContain("Версия 9.9.9");
    expect(versionLine).not.toContain("<a");
  });
});
