import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  UpdateCheckButton,
  UpdateControllerContext,
  UpdateFooterButton,
} from "../app/_components/update-control";

const noop = (): void => {};

describe("UpdateFooterButton", () => {
  it("shows the pill with the new version badge while an offer exists", () => {
    const html = renderToStaticMarkup(
      <UpdateControllerContext.Provider value={{ offer: { badge: "1.2.0" }, open: noop }}>
        <UpdateFooterButton />
      </UpdateControllerContext.Provider>,
    );

    expect(html).toContain('class="sidebar-update"');
    expect(html).toContain("Обновить программу");
    expect(html).toContain('class="sidebar-update-badge">1.2.0</span>');
  });

  it("stays hidden when no offer is known", () => {
    const html = renderToStaticMarkup(
      <UpdateControllerContext.Provider value={{ offer: null, open: noop }}>
        <UpdateFooterButton />
      </UpdateControllerContext.Provider>,
    );

    expect(html).toBe("");
  });

  it("stays hidden without the desktop bridge", () => {
    expect(renderToStaticMarkup(<UpdateFooterButton />)).toBe("");
  });
});

describe("UpdateCheckButton", () => {
  it("shows the settings check button in the desktop app", () => {
    const html = renderToStaticMarkup(
      <UpdateControllerContext.Provider value={{ offer: null, open: noop }}>
        <UpdateCheckButton />
      </UpdateControllerContext.Provider>,
    );

    expect(html).toContain('class="sidebar-check-update"');
    expect(html).toContain("Проверить обновление");
  });

  it("stays hidden without the desktop bridge", () => {
    expect(renderToStaticMarkup(<UpdateCheckButton />)).toBe("");
  });
});
