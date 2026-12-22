import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");

/** The rules inside the phone media block only. */
function phoneBlock(): string {
  const start = css.indexOf("@media (max-width: 48rem)");
  expect(start).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = css.indexOf("{", start); i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  throw new Error("unterminated phone media block");
}

describe("phone layout stylesheet", () => {
  it("hides the phone-only sidebar controls on desktop", () => {
    expect(css).toMatch(/\.sidebar-menu,\s*\.sidebar-backdrop,\s*\.sidebar-drawer-close\s*\{\s*display:\s*none;/);
  });

  it("turns the sidebar into a compact sticky bar and a fixed drawer on phones", () => {
    const phone = phoneBlock();
    expect(phone).toMatch(/\.sidebar\s*\{[^}]*position:\s*sticky;/);
    expect(phone).toMatch(/\.sidebar\s*\{[^}]*overflow:\s*visible;/);
    expect(phone).toMatch(/\.sidebar-menu\s*\{[^}]*min-height:\s*2\.5rem;/);
    expect(phone).toMatch(/\.sidebar\[data-drawer-open="true"\] \.sidebar-panel\s*\{[^}]*position:\s*fixed;/);
    expect(phone).toMatch(/\.sidebar\[data-drawer-open="true"\] \.sidebar-backdrop\s*\{[^}]*position:\s*fixed;/);
    expect(phone).toMatch(/\.sidebar-panel\s*\{\s*display:\s*none;/);
  });

  it("keeps cards, contacts, menus and the bulk bar inside a phone viewport", () => {
    const phone = phoneBlock();
    expect(phone).toMatch(/\.bulk-bar\s*\{[^}]*left:\s*0\.5rem;[^}]*right:\s*0\.5rem;[^}]*transform:\s*none;/);
    expect(phone).toMatch(/overflow-wrap:\s*anywhere;/);
    expect(phone).toMatch(/\.undo-chip\s*\{[^}]*max-width:\s*100%;/);
    expect(phone).toMatch(/\.tag-menu\s*\{[^}]*max-width:\s*calc\(100vw - 2\.5rem\);/);
    expect(phone).toMatch(/\.detail-image\s*\{[^}]*max-width:\s*100%;/);
    expect(phone).toMatch(/\.search-field\s*\{[^}]*max-width:\s*none;/);
  });

  it("gives the crawl strip a phone-sized tap target", () => {
    const phone = phoneBlock();
    expect(phone).toMatch(/\.crawl-strip\s*\{[^}]*min-height:\s*2\.25rem;/);
  });

  it("sizes the dialogs to the viewport", () => {
    expect(css).toMatch(/\.undo-dialog\s*\{[^}]*width:\s*min\(26rem, calc\(100vw - 1\.5rem\)\);/);
  });

  it("keeps the device sync warning notice on design tokens", () => {
    expect(css).toMatch(/:root\s*\{[^}]*--vip-soft:\s*#f7efe2;/s);
    const start = css.indexOf(".device-sync-notice.is-warning {");
    expect(start).toBeGreaterThan(-1);
    const rule = css.slice(start, css.indexOf("}", start));
    expect(rule).toContain("background: var(--vip-soft);");
  });
});
