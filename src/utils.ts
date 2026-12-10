import getBoqUrl from "./boqEndpoint.js";
import boqParser from "./boqParser.js";
import { HttpStatusError, ResponseFormatError, ScrapeIncompleteError, type PageFetchError } from "./errors.js";
import { DEFAULT_RETRY, withRetry } from "./retry.js";
import { SortEnum, type FetchRawPageParams, type FetchReviewsParams, type JsonArray, type PaginateReviewsParams, type ParsedReview, type RawPage, type Validate } from "./types.js";

/**
 * Check that a string is a URL on `google.com` or one of its subdomains.
 *
 * @param url The URL to check.
 * @throws {Error} If the URL cannot be parsed or is on another host.
 */
export function validateUrl(url: string): void {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`Invalid URL format: ${url}`);
  }

  // A trailing dot denotes the DNS root (e.g. "www.google.com."), so strip one
  // optional dot to treat fully-qualified hostnames the same as their normal form.
  const host = parsedUrl.hostname.replace(/\.$/, "");
  if (host !== "google.com" && !host.endsWith(".google.com")) {
    throw new Error(`Invalid host: ${host}`);
  }
}

/**
 * Extract the place id (`0x...:0x...`) that follows `!1s` in a Maps place URL.
 * When the URL holds two, the second one is the place itself.
 *
 * @param url A Google Maps place URL.
 * @returns The place id.
 * @throws {Error} If the URL contains no place id.
 */
export function extractPlaceId(url: string): string {
  const m = [...url.matchAll(/!1s([a-zA-Z0-9_:]+)!/g)];
  if (!m[0]?.[1]) {
    throw new Error("Invalid URL");
  }
  return m[1]?.[1] ? m[1][1] : m[0][1];
}

/**
 * Validate scraper input parameters, throwing on invalid values.
 *
 * @param options           - The parameters to validate.
 * @param options.url       - The Google Maps URL (must be on `google.com` or a subdomain).
 * @param options.sort_type - Sort order name key that resolves to a numeric `SortEnum` value.
 * @param options.pages     - Number of pages (must be a number).
 * @param options.clean     - Whether to return parsed reviews (must be boolean).
 * @throws {Error} If any parameter is invalid.
 */
export function validateParams({ url, sort_type, pages, clean }: Validate) {
  validateUrl(url);

  // Numeric TypeScript enums emit a reverse mapping, so `SortEnum` also has the
  // keys "1"-"4" whose values are the *name* strings. Resolving the value and
  // requiring a number rejects those reverse keys (and inherited keys) rather
  // than accepting mere key presence.
  const sortValue = SortEnum[sort_type as keyof typeof SortEnum];
  if (typeof sortValue !== "number") {
    const validSortTypes = Object.keys(SortEnum).filter((key) => Number.isNaN(Number(key)));
    throw new Error(`Invalid sort type: ${sort_type}. Expected: ${validSortTypes.join(", ")}`);
  }

  if (Number.isNaN(pages)) {
    throw new Error(`Invalid pages value: ${pages}`);
  }

  if (typeof clean !== "boolean") {
    throw new Error(`Invalid value for 'clean': ${clean}`);
  }
}

/**
 * Fetch a single page of raw reviews from the BOQ endpoint.
 *
 * @param options                 - The fetch parameters.
 * @param options.placeId         - The Google Place ID.
 * @param options.sortOrder       - Sort order enum value.
 * @param options.client          - The HTTP client to use.
 * @param options.paginationToken - Token for fetching the next page.
 * @param options.timeoutMs       - Request timeout in milliseconds.
 * @returns The raw JSON array response.
 * @throws {Error} On fetch failure or invalid response format.
 */
export async function fetchReviews({ placeId, sortOrder, client, paginationToken = "", timeoutMs = DEFAULT_RETRY.timeoutMs }: FetchReviewsParams): Promise<JsonArray> {
  const apiUrl = getBoqUrl({ placeId, sortOrder, paginationToken });
  const response = await client.fetch(apiUrl, { timeout: timeoutMs });

  if (!response.ok) {
    throw new HttpStatusError(response.status, response.statusText);
  }

  const textData = await response.text();

  const parts = textData.split(")]}'");
  const rawJson = parts.length > 1 ? parts[1] : parts[0];

  if (!rawJson) {
    throw new ResponseFormatError("No valid JSON data found in the response.");
  }

  let data: unknown;
  try {
    data = JSON.parse(rawJson);
  } catch (error) {
    throw new ResponseFormatError(`Response is not JSON: ${(error as Error).message}`);
  }
  if (!Array.isArray(data)) {
    throw new ResponseFormatError("Invalid JSON data found in the response.");
  }

  return data as JsonArray;
}

/**
 * Extract the review array and pagination token from a raw BOQ response.
 *
 * @param data The raw JSON-parsed response.
 * @returns An object with `reviews` and `nextToken`, or `null` if extraction fails.
 */
export function extractPage(data: unknown): { reviews: JsonArray; nextToken: string } | null {
  if (!Array.isArray(data) || data.length < 2) return null;
  const payload = data[1];
  if (!Array.isArray(payload) || payload.length <= 10 || !payload[10]) return null;
  const node = payload[10];
  if (!Array.isArray(node) || node.length < 3 || !Array.isArray(node[2])) return null;
  return {
    reviews: node[2] as JsonArray,
    nextToken: node.length > 6 && typeof node[6] === "string" ? node[6] : "",
  };
}

/**
 * Whether a raw BOQ response is Google's answer for a place with no reviews:
 * the usual envelope with the review node at `data[1][10]`, but no review list
 * in the node (`node[2]` null) and an empty page token (`node[6]` ""), as
 * observed on 10 Dec 2026 (`tests/fixtures/boq-no-reviews.json`). Google
 * answers a well-formed place id that does not exist the same way.
 *
 * @param data The raw JSON-parsed response.
 * @returns `true` only for exactly that shape.
 */
export function isNoReviewsPage(data: unknown): boolean {
  if (!Array.isArray(data) || data.length < 2) return false;
  const payload = data[1];
  if (!Array.isArray(payload) || payload.length <= 10) return false;
  const node = payload[10];
  return Array.isArray(node) && node[2] == null && node[6] === "";
}

/**
 * Fetch one page of raw reviews, retrying transient failures.
 *
 * A first page in the no-reviews shape (`isNoReviewsPage`) yields an empty
 * last page. Any other body without a review list, on the first page or a
 * later one, means the response changed or was blocked, so it is a
 * `ResponseFormatError` rather than a run that silently ends with no reviews.
 *
 * @param options           - The page parameters.
 * @param options.placeId   - The Google Place ID.
 * @param options.sortOrder - Sort order enum value.
 * @param options.client    - The HTTP client to use.
 * @param options.token     - Page token from the previous page; empty for the first page.
 * @param options.retry     - Retry tuning.
 * @returns The raw reviews and the token of the next page (`""` on the last page).
 * @throws {PageFetchError} When the page cannot be fetched.
 */
export async function fetchRawPage({ placeId, sortOrder, client, token = "", retry = {} }: FetchRawPageParams): Promise<RawPage> {
  return withRetry(async timeoutMs => {
    const data = await fetchReviews({ placeId, sortOrder, client, paginationToken: token, timeoutMs });
    const page = extractPage(data);
    if (page) return page;
    if (!token && isNoReviewsPage(data)) return { reviews: [], nextToken: "" };
    throw new ResponseFormatError("Response has no review list.");
  }, retry, token || null);
}

/**
 * Fetch multiple pages of reviews, optionally parsing into structured objects.
 *
 * Each page is retried on its own (see `RetryOptions`). If a page still fails,
 * a `ScrapeIncompleteError` carries the reviews fetched so far and the cursor
 * to resume from.
 *
 * @param options           - Pagination parameters.
 * @param options.placeId   - The Google Place ID.
 * @param options.sortOrder - Sort order enum value.
 * @param options.pages     - Number of pages to fetch (`-1` for all).
 * @param options.clean     - When `true`, return parsed `ParsedReview` objects.
 * @param options.client    - The HTTP client to use.
 * @param options.cursor    - Page token to start from instead of the first page.
 * @param options.retry     - Retry tuning per page.
 * @returns An array of raw review data or parsed `ParsedReview` objects.
 * @throws {ScrapeIncompleteError} When a page fails after its retries.
 */
export async function paginateReviews({ placeId, sortOrder, pages, clean, client, cursor = null, retry = {} }: PaginateReviewsParams): Promise<ParsedReview[] | JsonArray> {
  const maxReviews = pages === -1 ? Infinity : pages * 10;
  const output = (reviews: JsonArray) => (clean ? boqParser(reviews) : reviews);

  let allReviews: JsonArray = [];
  let token = cursor ?? "";

  for (;;) {
    let page: RawPage;
    try {
      page = await fetchRawPage({ placeId, sortOrder, client, token, retry });
    } catch (error) {
      throw new ScrapeIncompleteError(output(allReviews), token || null, error as PageFetchError);
    }
    allReviews.push(...page.reviews);

    const done = !page.nextToken || page.nextToken === token || pages === 1 || allReviews.length >= maxReviews;
    if (done) break;
    token = page.nextToken;
  }

  if (allReviews.length > maxReviews) {
    allReviews = allReviews.slice(0, maxReviews);
  }

  return output(allReviews);
}
