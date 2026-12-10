import { createClient } from "./client.js";
import { toItem } from "./item.js";
import { SortEnum, type ReviewItem, type ReviewPage, type ReviewPageRequest } from "./types.js";
import { extractPlaceId, fetchRawPage, validateUrl } from "./utils.js";

const PLACE_ID = /^0x[0-9a-f]+:0x[0-9a-f]+$/i;

/**
 * Resolve the contract target to a place id (`0x...:0x...`).
 *
 * @param target The contract target; `place_id` wins over `url`.
 * @returns The place id.
 * @throws {Error} When neither field yields a place id.
 */
export function resolvePlaceId(target: ReviewPageRequest["target"]): string {
  if (target.place_id) {
    if (!PLACE_ID.test(target.place_id)) {
      throw new Error(`Invalid place_id: ${target.place_id} (expected 0x...:0x...)`);
    }
    return target.place_id;
  }
  if (target.url) {
    validateUrl(target.url);
    return extractPlaceId(target.url);
  }
  throw new Error("target needs a place_id or a url");
}

/**
 * Fetch exactly one page (about 10 reviews) of a place's Google Maps reviews,
 * newest first, in the VoC fetcher contract shape. Never loops: call it again
 * with `next_cursor` for the next page.
 *
 * Transient failures (timeouts, network errors, HTTP 429 and 5xx) are retried
 * with exponential backoff and jitter; see `RetryOptions`.
 *
 * @param request - Target, cursor, optional `stop_at_external_id`, proxy and retry tuning.
 * @returns The page: `items`, `next_cursor` (null on the last page or at the stop id),
 *          `reported_total` (always null: the endpoint does not report it) and `fetched_at`.
 * @throws {Error} When the target is invalid.
 * @throws {PageFetchError} When the page cannot be fetched.
 */
export async function fetchReviewPage(request: ReviewPageRequest): Promise<ReviewPage> {
  if (request.platform !== undefined && request.platform !== "google") {
    throw new Error(`Unsupported platform: ${String(request.platform)}`);
  }
  const placeId = resolvePlaceId(request.target);
  const cursor = request.cursor || "";
  const client = createClient({
    proxy: { url: request.proxy?.proxyUrl, tls: request.proxy?.ignoreTls ?? false },
  });

  const page = await fetchRawPage({
    placeId,
    sortOrder: SortEnum.newest,
    client,
    token: cursor,
    retry: request.retry ?? {},
  });
  const fetchedAt = new Date().toISOString();

  let items = page.reviews.map(toItem).filter((item): item is ReviewItem => item !== null);
  let nextCursor: string | null = page.nextToken && page.nextToken !== cursor ? page.nextToken : null;

  const stopAt = request.stop_at_external_id;
  if (stopAt) {
    const index = items.findIndex(item => item.external_id === stopAt);
    if (index !== -1) {
      items = items.slice(0, index);
      nextCursor = null;
    }
  }

  return { items, next_cursor: nextCursor, reported_total: null, fetched_at: fetchedAt };
}
