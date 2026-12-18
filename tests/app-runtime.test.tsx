import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AppLink } from "../app/_ui/app-link";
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
