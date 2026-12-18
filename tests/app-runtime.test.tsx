import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AppLink, shouldHandleClientClick } from "../app/_ui/app-link";
import { closesDrawerOnEscape } from "../app/_ui/escape";
import {
  AppRuntimeProvider,
  defaultRuntime,
  useRuntime,
  type AppRuntime,
} from "../app/_ui/runtime";

function runtime(overrides: Partial<AppRuntime> = {}): AppRuntime {
  return { ...defaultRuntime, ...overrides };
}

describe("AppLink", () => {
  it("keeps the path unchanged with the default runtime", () => {
    expect(renderToStaticMarkup(<AppLink href="/?tab=all">Все</AppLink>)).toBe(
      '<a href="/?tab=all">Все</a>',
    );
  });

  it("uses the runtime href adapter for internal paths", () => {
    const hash = runtime({ href: (path) => `#${path}` });
    expect(
      renderToStaticMarkup(
        <AppRuntimeProvider value={hash}>
          <AppLink href="/about">О программе</AppLink>
        </AppRuntimeProvider>,
      ),
    ).toBe('<a href="#/about">О программе</a>');
  });

  it("leaves external, mailto, tel and anchor links untouched under a hash adapter", () => {
    const hash = runtime({ href: (path) => `#${path}` });
    for (const href of ["https://bobr.by", "//cdn.example/x", "mailto:a@b.ru", "tel:+375291234567", "#card-1"]) {
      const html = renderToStaticMarkup(
        <AppRuntimeProvider value={hash}>
          <AppLink href={href}>x</AppLink>
        </AppRuntimeProvider>,
      );
      expect(html).toBe(`<a href="${href}">x</a>`);
    }
  });
});

function Probe(): string {
  const value = useRuntime();
  return `${value.pathname}|${value.searchParams.get("q") ?? ""}|${value.version}`;
}

describe("closesDrawerOnEscape", () => {
  it("lets Escape close the drawer only when no modal dialog owns the key", () => {
    expect(closesDrawerOnEscape("Escape", 0)).toBe(true);
    expect(closesDrawerOnEscape("Escape", 1)).toBe(false);
    expect(closesDrawerOnEscape("Enter", 0)).toBe(false);
  });
});

describe("shouldHandleClientClick", () => {
  const click = {
    clientNavigation: true,
    href: "/?tab=all",
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
  };

  it("intercepts an unmodified internal left click only in the client-routed SPA", () => {
    expect(shouldHandleClientClick(click)).toBe(true);
    expect(shouldHandleClientClick({ ...click, clientNavigation: false })).toBe(false);
    expect(shouldHandleClientClick({ ...click, href: "https://bobr.by" })).toBe(false);
    expect(shouldHandleClientClick({ ...click, href: "//cdn.example/x" })).toBe(false);
    expect(shouldHandleClientClick({ ...click, ctrlKey: true })).toBe(false);
    expect(shouldHandleClientClick({ ...click, metaKey: true })).toBe(false);
    expect(shouldHandleClientClick({ ...click, shiftKey: true })).toBe(false);
    expect(shouldHandleClientClick({ ...click, altKey: true })).toBe(false);
    expect(shouldHandleClientClick({ ...click, button: 1 })).toBe(false);
    expect(shouldHandleClientClick({ ...click, target: "_blank" })).toBe(false);
    expect(shouldHandleClientClick({ ...click, defaultPrevented: true })).toBe(false);
  });
});

describe("useRuntime", () => {
  it("falls back to the default runtime without a provider", () => {
    expect(renderToStaticMarkup(<Probe />)).toBe("/||0");
  });

  it("reads the pathname, search params and version from the provider", () => {
    const provided = runtime({
      pathname: "/vacancy/12",
      searchParams: new URLSearchParams("q=грузчик"),
      version: 3,
    });
    expect(
      renderToStaticMarkup(
        <AppRuntimeProvider value={provided}>
          <Probe />
        </AppRuntimeProvider>,
      ),
    ).toBe("/vacancy/12|грузчик|3");
  });

  it("hands out the provider's refresh function", () => {
    let seen: AppRuntime | null = null;
    function Capture(): null {
      seen = useRuntime();
      return null;
    }
    const refresh = (): void => {};
    renderToStaticMarkup(
      <AppRuntimeProvider value={runtime({ refresh })}>
        <Capture />
      </AppRuntimeProvider>,
    );
    expect(seen!.refresh).toBe(refresh);
  });
});
