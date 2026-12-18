import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { contentHashInput, contactBytes, prepareVacancy } from "../core/domain/cards";
import type { VacancyCard } from "../core/domain/types";
import { contentHashOf, imageHashOf } from "../lib/repository";
import { makeCard } from "./helpers/card";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const sha256Hex = async (input: string | Uint8Array): Promise<string> =>
  createHash("sha256")
    .update(typeof input === "string" ? input : Buffer.from(input))
    .digest("hex");

const phoneImage = {
  kind: "phone" as const,
  operator: "velcom",
  src: `data: image/png;base64,${PNG_BASE64}`,
  base64: PNG_BASE64,
};

const emailLink = {
  kind: "email" as const,
  operator: null,
  src: "https://bobr.by/static/mail.png",
  base64: null,
};

describe("core card preparation", () => {
  it("computes the same content hash as the desktop implementation", async () => {
    const card = makeCard({ company: "ООО Тест", unp: "100000000", isVip: true });
    const prepared = await prepareVacancy(card, sha256Hex);
    expect(contentHashInput(card)).toBe(
      [
        card.title,
        card.descriptionHtml,
        card.descriptionText,
        card.salaryRaw ?? "",
        card.contactName ?? "",
        card.company ?? "",
        card.companyUrl ?? "",
        card.unp ?? "",
        card.city ?? "",
        card.publishedRaw,
        card.isVip ? "1" : "0",
      ].join("\u0000"),
    );
    expect(prepared.contentHash).toBe(contentHashOf(card));
  });

  it("computes the same image hash and bytes for base64 and plain URL contacts", async () => {
    const card = makeCard({ contacts: [phoneImage, emailLink] });
    const prepared = await prepareVacancy(card, sha256Hex);

    expect(prepared.contacts[0].imageHash).toBe(imageHashOf(phoneImage));
    expect(Buffer.from(prepared.contacts[0].bytes)).toEqual(Buffer.from(PNG_BASE64, "base64"));
    expect(Buffer.from(contactBytes(phoneImage))).toEqual(Buffer.from(PNG_BASE64, "base64"));

    expect(prepared.contacts[1].imageHash).toBe(imageHashOf(emailLink));
    expect(Buffer.from(prepared.contacts[1].bytes)).toEqual(Buffer.from(emailLink.src, "utf8"));
    expect(Buffer.from(contactBytes(emailLink))).toEqual(Buffer.from(emailLink.src, "utf8"));
  });

  it("keeps one contact per kind and image, with the first original position", async () => {
    const duplicate: VacancyCard["contacts"][number] = { ...phoneImage, operator: "mts" };
    const sameBytesOtherKind: VacancyCard["contacts"][number] = {
      ...phoneImage,
      kind: "email",
      operator: null,
    };
    const card = makeCard({
      contacts: [emailLink, phoneImage, duplicate, sameBytesOtherKind],
    });
    const prepared = await prepareVacancy(card, sha256Hex);

    expect(prepared.contacts.map((contact) => [contact.kind, contact.position])).toEqual([
      ["email", 0],
      ["phone", 1],
      ["email", 3],
    ]);
    expect(prepared.contacts[1].operator).toBe("velcom");
    expect(prepared.contacts.map((contact) => contact.hasImage)).toEqual([false, true, true]);
  });
});
