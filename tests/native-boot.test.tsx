import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";

import type { AppDataClient } from "../app/_data/app-data";
import { useRuntime } from "../app/_ui/runtime";
import { chooseRuntime, type NativeRuntime } from "../web/src/client-choice";
import { ViteRuntimeProvider, connectResume } from "../web/src/runtime";

function fakeClient(tag: string): AppDataClient {
  return { tag } as unknown as AppDataClient;
}

describe("chooseRuntime", () => {
  it("boots the native runtime on Capacitor and returns the HTTP runtime elsewhere", async () => {
    const booted: NativeRuntime = {
      client: fakeClient("native"),
      subscribeResume: () => () => {},
    };
    let boots = 0;
    const boot = async (): Promise<NativeRuntime> => {
      boots += 1;
      return booted;
    };
    const http: NativeRuntime = {
      client: fakeClient("http"),
      subscribeResume: () => () => {},
    };

    expect(await chooseRuntime(true, boot, http)).toBe(booted);
    expect(boots).toBe(1);
    expect(await chooseRuntime(false, boot, http)).toBe(http);
    expect(boots).toBe(1);
  });

  it("passes a boot failure up instead of falling back to HTTP", async () => {
    const http: NativeRuntime = {
      client: fakeClient("http"),
      subscribeResume: () => () => {},
    };
    await expect(
      chooseRuntime(
        true,
        async () => {
          throw new Error("boom");
        },
        http,
      ),
    ).rejects.toThrow("boom");
  });
});

describe("ViteRuntimeProvider client injection", () => {
  it("hands the given client to the screens", () => {
    const client = fakeClient("injected");
    function Probe() {
      const runtime = useRuntime();
      return String((runtime.client as unknown as { tag: string }).tag);
    }
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ["/"] },
        createElement(ViteRuntimeProvider, { client, children: createElement(Probe) }),
      ),
    );
    expect(html).toBe("injected");
  });
});

describe("connectResume", () => {
  it("refreshes on every resume notification and unsubscribes when told", () => {
    const box: { handler: (() => void) | null } = { handler: null };
    let unsubscribed = 0;
    const subscribe = (next: () => void): (() => void) => {
      box.handler = next;
      return () => {
        unsubscribed += 1;
      };
    };
    let refreshed = 0;
    const unsubscribe = connectResume(subscribe, () => {
      refreshed += 1;
    });
    const fire = (): void => {
      box.handler?.();
    };
    fire();
    fire();
    expect(refreshed).toBe(2);
    unsubscribe();
    expect(unsubscribed).toBe(1);
  });

  it("does nothing without a subscription", () => {
    const unsubscribe = connectResume(undefined, () => {
      throw new Error("must not be called");
    });
    expect(typeof unsubscribe).toBe("function");
    unsubscribe();
  });
});
