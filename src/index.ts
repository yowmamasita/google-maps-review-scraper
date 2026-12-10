import { SortEnum, type JsonArray, type ParsedReview, type Scraper } from "./types.js";
import { validateParams, paginateReviews, extractPlaceId } from "./utils.js";
import { createClient } from "./client.js";
import { ScrapeIncompleteError } from "./errors.js";

export { fetchReviewPage, resolvePlaceId } from "./page.js";
export { toItem } from "./item.js";
export { HttpStatusError, PageFetchError, ResponseFormatError, ScrapeIncompleteError } from "./errors.js";
export { DEFAULT_RETRY, type RetryOptions } from "./retry.js";
export type { ParsedReview, ReviewItem, ReviewPage, ReviewPageRequest, Scraper } from "./types.js";

/**
 * Scrape Google Maps reviews for a given place URL.
 *
 * Every page is retried on its own. If a page still fails, the call rejects
 * with a `ScrapeIncompleteError` that holds the reviews fetched so far and the
 * `cursor` to pass back in to continue.
 *
 * @param options                    - Scraper configuration.
 * @param options.url                - Full Google Maps place URL.
 * @param options.sort_type          - Sort order: `"relevant"`, `"newest"`, `"highest_rating"`, `"lowest_rating"`.
 * @param options.pages              - Number of pages to fetch (`-1` for all, default).
 * @param options.clean              - When `true`, return parsed `ParsedReview` objects.
 * @param options.proxy              - Optional proxy configuration.
 * @param options.proxy.proxyUrl     - Proxy URL string.
 * @param options.proxy.ignoreTls    - Bypass TLS errors when using the proxy.
 * @param options.cursor             - Page token to start from (resume), e.g. `ScrapeIncompleteError.cursor`.
 * @param options.retry              - Retry tuning per page.
 * @returns An array of raw review data or parsed `ParsedReview` objects.
 * @throws {ScrapeIncompleteError} If a page fails after its retries.
 * @throws {Error} If the URL is invalid or scraping fails otherwise.
 */
export async function scraper(
  {
    url,
    sort_type = "relevant",
    pages = -1,
    clean = false,
    proxy: {
      proxyUrl = undefined,
      ignoreTls = false
    } = {},
    cursor = null,
    retry = {}
  }: Scraper
): Promise<ParsedReview[] | JsonArray> {
  try {
    validateParams({ url, sort_type, pages, clean });

    const sortValue = SortEnum[sort_type as keyof typeof SortEnum] as 1 | 2 | 3 | 4;
    const placeId = extractPlaceId(url);

    const client = createClient({ proxy: { url: proxyUrl, tls: ignoreTls } });

    return await paginateReviews({ placeId, sortOrder: sortValue, pages, clean, client, cursor, retry });
  } catch (e) {
    if (e instanceof ScrapeIncompleteError) throw e;
    throw new Error(`Scraper Error: ${e instanceof Error ? e.message : e}`);
  }
}
