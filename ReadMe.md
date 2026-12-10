# google-maps-review-scraper (fork)

Fetches **every** Google Maps review of a place over plain HTTP, newest first, with no browser and no Google account.

This is a fork of [YasogaN/google-maps-review-scraper](https://github.com/YasogaN/google-maps-review-scraper) (MIT). The scraping code comes from upstream; this fork exists to add what review monitoring needs (see [Roadmap](#roadmap)).

## Why this one

Since early 2026 Google Maps shows signed-out browsers a "limited view" that holds back all but about 5 reviews of a place. Every browser-based scraper runs into it. This library calls the same internal endpoint the Maps web app uses, through a browser-impersonating HTTP client ([impit](https://github.com/apify/impit)), and is not capped.

We tested seven open-source scrapers on 10 Dec 2026 from a server in Germany, all sorted newest first, against the review count Google shows on the listing:

| Scraper | Approach | Starbucks Plaza Indonesia Lv 4 (116 reviews) |
|---|---|---|
| **YasogaN/google-maps-review-scraper** | HTTP, internal endpoint | **116 / 116 in 29 s** |
| gosom/google-maps-scraper | Browser | 5 / 116 (reports "limited view" itself) |
| georgekhananaev/google-reviews-scraper-pro | Selenium | Failed ("Reviews tab not found"); signed-out runs are capped at 5 per its README |
| jinef-john/google-maps-scraper | HTTP | 3 / 116 (review endpoint returns nothing, keeps the 3 featured reviews) |
| piyush-gambhir/google-reviews-scraping | Playwright | Failed, no reason given |
| gaspa93/googlemaps-scraper | Selenium | 0 / 116 |

Scale test with this library on Sate & Seafood Senayan, Kebon Sirih, Jakarta (3,707 reviews):

- **3,707 / 3,707** in 12.5 min (about 1.4 s per page of ~10 reviews), every review back to January 2013
- no duplicates, strictly sorted newest to oldest
- 1,736 with text, 344 with photos, 475 with an owner reply
- rating-only reviews are included, which is why the totals match Google's count exactly
- the first attempt stopped at 2,330 when one page timed out: the library does not retry or resume (see [Roadmap](#roadmap))

## Usage

Requires Node.js 22.12 or newer.

```bash
pnpm install
pnpm build
```

```ts
import { scraper } from "google-maps-review-scraper";

const reviews = await scraper({
  // any Maps place URL that contains the place id after !1s
  url: "https://www.google.com/maps/place/x/@-6.18,106.82,17z/data=!4m6!3m5!1s0x2e69f431d9cebd21:0x46bb7945db779a67!8m2!3d-6.18!4d106.82",
  sort_type: "newest", // "relevant" | "newest" | "highest_rating" | "lowest_rating"
  pages: -1,           // -1 = all pages; each page is ~10 reviews
  clean: true,         // parsed objects instead of raw JSON arrays
  // proxy: { proxyUrl: "http://proxy:8080", ignoreTls: false },
});
```

To get everything, use `sort_type: "newest"` with `pages: -1`. To check for new reviews only, fetch `pages: 1` or `2` with `"newest"` and stop at the newest review id you already have.

The place id (`0x...:0x...`) can be found in any Google Maps place URL after `!1s`. More on URL formats: [docs/urls/place.md](docs/urls/place.md).

## Output (`clean: true`)

An array of reviews; the full schema is in [docs/outputs/clean.md](docs/outputs/clean.md).

```json
{
  "review_id": "Ci9DQUlRQUNvZENodHljRjlv...",
  "time": { "published": "1795528402057", "last_edited": null },
  "author": {
    "name": "Kirani Bararah",
    "profile_url": "https://lh3.googleusercontent.com/a/...",
    "url": "https://www.google.com/maps/contrib/100177549470031659712/reviews",
    "id": "100177549470031659712"
  },
  "review": { "rating": 5, "text": "", "language": null },
  "images": null,
  "source": "Google Local Search Panel",
  "response": null
}
```

Things the upstream docs get wrong or leave out, as observed in our runs:

- `time.published` is a Unix timestamp in **milliseconds**, as a string.
- `author.profile_url` holds the avatar image and `author.url` the contributor page (the docs have them swapped).
- `review.text` is `""` (not `null`) for rating-only reviews.
- `review.language` is `null` for most reviews (3,286 of 3,707 in the scale test), so detect the language yourself.
- `response` carries the owner's reply text and time when there is one.

## Roadmap

- [ ] Retry each page with backoff, and resume from the last page token instead of failing the whole run on one timeout
- [ ] Incremental mode: stop at a given review id or date, for periodic monitoring
- [ ] Language detection for reviews where Google leaves it empty
- [ ] Fix the `author` field swap

## Caveats

- The endpoint is internal and undocumented; Google can change or block it at any time. Keep a live test (`pnpm test:live`) in CI to notice early.
- Automated access to Google Maps goes against Google's terms of service. Use it responsibly: low concurrency, only the places you need, and a proxy if you scrape at volume.
- For a business that gives you access, the official [Google Business Profile API](https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/list) is the sanctioned way to read (and reply to) its reviews.

## Development

```bash
pnpm test          # unit + integration
pnpm test:live     # hits Google Maps for real
pnpm typecheck
```

Endpoint notes from upstream: [docs/endpoints](docs/endpoints).

## License

MIT, see [LICENSE](LICENSE). Original work by [YasogaN](https://github.com/YasogaN).
