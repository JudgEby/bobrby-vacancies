# Card parser

Covers: `lib/parser.ts`, `lib/types.ts`, `tests/fixtures/`, `tests/fixtures.test.ts`,
`tests/published-date.test.ts`, `tests/parse-card.test.ts`,
`tests/parse-listing-page.test.ts`.
Read when: parsing a card field, a selector stops matching, the site markup
changed, or the fixtures are refreshed.

Status: **implemented (Phase 1)**. No network, no database: HTML in, typed records
out. The crawl in `lib/sync.ts` is its only caller.

## Shapes

`lib/types.ts` holds the three shapes:

| Type | What it is |
|---|---|
| `ContactImage` | one contact picture: `kind` (`phone`/`email`), `operator` (the mobile operator class or null), the raw `src`, and `base64` — the payload after `base64,`, or null when the source is not a data URI |
| `VacancyCard` | one vacancy as printed in a list card; `publishedRaw` keeps the site's text, `publishedAt` is ISO 8601 with the inferred year |
| `ListingPage` | `totalCount`, `lastPage`, `cards` |

`lib/parser.ts` exports:

- `parseListingPage(html, baseUrl, now = new Date()): ListingPage`
- `parseCard(el, baseUrl, now = new Date()): VacancyCard`
- `parsePublishedDate(raw, now): Date`
- `ParserError`

## Where each field comes from

All card selectors are scoped to `div.page_listing_container`; the document-level
`rec_id` search is forbidden because a promo block and a side-bar advertisement
repeat the attribute. Page 1 holds 49 cards and every later page 50: page 1's
first slot is a `div.obn__fullimage` promo banner, not a vacancy. The listing
counter and the pager are read from the document.

| Field | Source |
|---|---|
| `externalId` | `rec_id` attribute of the card, part after `15_` |
| `url` | the first of `a.obn__item-title` / `a.obn__item_topsw_title` that has both an `href` and a non-empty title, resolved against the page URL; VIP cards only have the second selector |
| `title` | the same anchor; a trailing `<em>*</em>` site marker is dropped |
| `descriptionHtml` / `descriptionText` | `div.obn__item-info-desc`; text keeps `<br>` as a line break and decodes entities |
| `salaryRaw` | `li.obn__item-contacts-price`, label `Зарплата:` stripped; null when empty |
| `contactName` | `li.obn__item-contacts-name` |
| `company` / `companyUrl` | `li.obn__item-contacts-company a`, label `Организация:` stripped |
| `unp` | `li.obn__item-contacts-unp`, digits only (label `УНП:` dropped) |
| `city` | `div.obn__item_stdcity span` or `div.obn__item_vipcity span` |
| `publishedRaw` | `div.obn__item-footer-date`, e.g. `9 декабря 15:26` |
| `isVip` | `data-vip="1"` on the card |
| `contacts` | every `li.card-simple__phones div.null-phone img` (phones, in document order), then every `li.obn__item-contacts-email img` |

Notes that cost time if forgotten:

- Phone images are `src="data: image/png;base64,..."` **with a space after
  `data:`**; an attribute selector `^="data:image"` matches nothing.
- The operator class on `div.null-phone` may be absent (VIP cards) and is not
  limited to `velcom|mts|life|btc` — one card carried `viber`. The parser stores
  the first class other than `null-phone`, or null.
- 11 of the 49 cards on page 1 carry 2–3 numbers inside one
  `li.card-simple__phones`; every image becomes its own contact. An image
  without `src` is skipped and named in a `console.warn`, never dropped in
  silence.
- VIP cards have no `a.obn__item-title`; reading only that selector leaves 40 of
  49 titles empty.
- The operator class on `div.null-phone` is often absent and is not required.
- `data-page` also sits on the prev/next links, so `lastPage` is the maximum
  `data-page` in the pagination, never the last match.

## Publication date

The site prints `9 декабря 15:26` and no year. `parsePublishedDate` builds the
date in local time with the current year, and uses the previous year when the
result would be more than 24 hours in the future. A date without time is
accepted at 00:00. A day the month does not have (`31 февраля`, `29 февраля` of
a common year) is refused rather than rolled over into the next month; anything
unparsed raises `ParserError`.

`views` is not collected at all (owner decision, 2026-12-09): the live HTML ships
the counter empty and the number is filled by the site's JavaScript.

## Failure rules

The parser must fail loudly, never return an empty list:

| Situation | Result |
|---|---|
| no `div.obn__item` inside the container (checked first, so a captcha or error page says so) | `ParserError("no vacancy cards found")` |
| no `span.page_listing_counter` | `ParserError("listing counter not found")` |
| a card without `rec_id`, title, title link or publication date | `ParserError` naming the card index and `rec_id` |
| a title link that is not a valid URL | `ParserError` naming the card |
| an unknown date format or a day the month does not have | `ParserError` |

This matters in Phase 3: an empty card list on a complete pass would archive the
whole database.

## Fixtures

`tests/fixtures/page-1.html` and `page-2.html` are frozen copies of the live
list pages, downloaded 2026-12-09; `tests/fixtures/README.md` records the URLs,
the counts and the refresh procedure. Page 1 holds 49 cards plus a promotional
`div.obn__fullimage`; page 2 holds 50; 99 distinct ids across both.
`examples/` keeps the owner's own browser saves and is not a fixture.

## Links

A card's title and company links are resolved against the listing page address
and must come out as `http:` or `https:`. Anything else — a broken href or a
`javascript:` address from a tampered page — raises `ParserError` with the card's
`rec_id`, because the card renders that href directly.
