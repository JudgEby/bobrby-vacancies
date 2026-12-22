import { describe, expect, it } from "vitest";

import {
  createNativeActionsBridge,
  type BobrbyActionsNative,
} from "../adapters/capacitor/actions-native";

function fakePlugin(overrides: Partial<BobrbyActionsNative> = {}): BobrbyActionsNative {
  return {
    dial: async () => ({ ok: true }),
    share: async () => ({ ok: true }),
    ...overrides,
  };
}

describe("createNativeActionsBridge", () => {
  it("sends the number to the native dialer command", async () => {
    const seen: string[] = [];
    const actions = createNativeActionsBridge(
      fakePlugin({
        dial: async (options) => {
          seen.push(options.number);
          return { ok: true };
        },
      }),
    );
    await actions.dial("+375291111111");
    expect(seen).toEqual(["+375291111111"]);
  });

  it("rejects with a Russian message when the phone has no dialer", async () => {
    const actions = createNativeActionsBridge(
      fakePlugin({ dial: async () => ({ ok: false, code: "no-dialer" }) }),
    );
    await expect(actions.dial("+375291111111")).rejects.toThrow("Нет приложения для звонков");
  });

  it("sends the text and the subject to the native share command", async () => {
    const seen: Array<{ text: string; subject: string }> = [];
    const actions = createNativeActionsBridge(
      fakePlugin({
        share: async (options) => {
          seen.push({ text: options.text, subject: options.subject });
          return { ok: true };
        },
      }),
    );
    await actions.share("Продавец\n\nhttps://bobr.by/job/vacancy/1", "Продавец");
    expect(seen).toEqual([{ text: "Продавец\n\nhttps://bobr.by/job/vacancy/1", subject: "Продавец" }]);
  });

  it("rejects with a Russian message when the share sheet cannot open", async () => {
    const actions = createNativeActionsBridge(
      fakePlugin({ share: async () => ({ ok: false, code: "no-share" }) }),
    );
    await expect(actions.share("текст", "Продавец")).rejects.toThrow(
      "Не удалось открыть окно «Поделиться»",
    );
  });
});
