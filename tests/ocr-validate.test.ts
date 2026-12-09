import { describe, expect, it } from "vitest";

import { validateContact, validateEmail, validatePhone } from "../lib/ocr-validate";

describe("validatePhone", () => {
  it.each([
    ["+375 29 6319585", "+375296319585"],
    ["+375296319585", "+375296319585"],
    ["80 29 631-95-85", "+375296319585"],
    ["375296319585", "+375296319585"],
    ["296319585", "+375296319585"],
    ["+375 (29) 631 95 85", "+375296319585"],
    ["29-631-95-85", "+375296319585"],
  ])("normalises %s to %s", (raw, expected) => {
    const result = validatePhone(raw);
    expect(result).toEqual({ value: expected, valid: true });
  });

  it.each([
    ["6319585", "seven digits are not a number"],
    ["", "empty text"],
    ["+375 29 631958", "eleven digits"],
    ["+1 202 555 0143", "a foreign country code"],
    ["no digits at all", "letters only"],
  ])("rejects %s (%s)", (raw) => {
    expect(validatePhone(raw)).toEqual({ value: null, valid: false });
  });
});

describe("validateEmail", () => {
  it.each([
    ["SS-Innova2@mail.ru", "ss-innova2@mail.ru"],
    ["a.b-c_d@sub.example.by", "a.b-c_d@sub.example.by"],
    ["  tehno_sts@mail.ru  ", "tehno_sts@mail.ru"],
  ])("normalises %s to %s", (raw, expected) => {
    expect(validateEmail(raw)).toEqual({ value: expected, valid: true });
  });

  it.each([
    ["no-at-sign.ru"],
    ["a@b"],
    ["a b@c.ru"],
    ["@mail.ru"],
    [""],
    ["user@mail."],
  ])("rejects %s", (raw) => {
    expect(validateEmail(raw)).toEqual({ value: null, valid: false });
  });
});

describe("validateContact", () => {
  it("routes by kind", () => {
    expect(validateContact("phone", "+375 29 6319585").value).toBe("+375296319585");
    expect(validateContact("email", "SS-Innova2@mail.ru").value).toBe("ss-innova2@mail.ru");
    expect(validateContact("email", "+375 29 6319585").valid).toBe(false);
  });
});
