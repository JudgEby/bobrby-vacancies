# List-page fixtures

Frozen copies of the live listing pages of `https://bobr.by/job/vacancy/`, used as
the only input of the parser tests.

| File | URL | Downloaded |
|---|---|---|
| `page-1.html` | `https://bobr.by/job/vacancy/` | 2026-12-09 |
| `page-2.html` | `https://bobr.by/job/vacancy/?page=2` | 2026-12-09 |

Request: a plain `GET` with `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64)`,
one request at a time, 2 s apart. Both answered `200`, about 380 KB and 400 KB —
the files carry the server bytes, not a browser save, so links are relative and
there are no `inited` classes.

## Facts pinned by this snapshot

- Listing counter (`span.page_listing_counter`): `939` on both pages.
- Cards (`div.obn__item` inside `div.page_listing_container`): 49 on page 1,
  50 on page 2; 99 distinct `rec_id` values across the two.
- Page 1 holds one promotional `div.obn__fullimage` with `rec_id="15_3989739"`
  inside the container; it is not a vacancy.
- Both pages carry one advertising link in the side bar, outside the container,
  with `rec_id="15_3874568"`. That number is also a real card on page 1, so a
  parser that counts `rec_id` across the whole document gets the wrong number.
- Highest `data-page` on `a.std__pagination_item`: `19`. `data-page` also sits on
  the prev/next links, so the last page is the maximum, not the last element.
- Phones per card: 11 of the 49 cards on page 1 carry 2–3 numbers, all inside one
  `li.card-simple__phones`. The operator class on `div.null-phone` is often absent
  (VIP cards) and is not limited to the four mobile operators.

## How to refresh

Download both pages together (never one alone), then update the counts above and
the pinned values in `tests/parse-card.test.ts` and
`tests/parse-listing-page.test.ts` in the same commit. A page whose shape changed
must make the tests fail, not be silently accepted.
