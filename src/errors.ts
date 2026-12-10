/**
 * The endpoint answered with an HTTP status other than 2xx.
 * 429 and 5xx are retried; every other status is not.
 */
export class HttpStatusError extends Error {
  override readonly name = "HttpStatusError";
  readonly status: number;

  constructor(status: number, statusText: string) {
    super(`Failed to fetch: ${status} ${statusText}`);
    this.status = status;
  }
}

/** The endpoint answered, but the body is not the review payload we expect. Not retried. */
export class ResponseFormatError extends Error {
  override readonly name = "ResponseFormatError";
}

/**
 * A single page could not be fetched, after `attempts` tries for transient
 * failures or at once for permanent ones. `cursor` is the page token that was
 * requested (`null` for the first page), so the caller can try the same page again later.
 */
export class PageFetchError extends Error {
  override readonly name = "PageFetchError";
  readonly attempts: number;
  readonly status: number | null;
  readonly retryable: boolean;
  readonly cursor: string | null;

  constructor(
    message: string,
    details: { attempts: number; status: number | null; retryable: boolean; cursor: string | null; cause: unknown },
  ) {
    super(message, { cause: details.cause });
    this.attempts = details.attempts;
    this.status = details.status;
    this.retryable = details.retryable;
    this.cursor = details.cursor;
  }
}

/**
 * `scraper()` stopped before the last page. `reviews` holds everything fetched
 * so far (in the requested output format) and `cursor` is the token of the page
 * that failed: pass it back as `scraper({ ..., cursor })` to continue from there.
 */
export class ScrapeIncompleteError extends Error {
  override readonly name = "ScrapeIncompleteError";
  readonly reviews: unknown[];
  readonly cursor: string | null;

  constructor(reviews: unknown[], cursor: string | null, cause: PageFetchError) {
    super(
      `Scraper Error: stopped after ${reviews.length} reviews: ${cause.message}. ` +
        "Resume with the cursor on this error.",
      { cause },
    );
    this.reviews = reviews;
    this.cursor = cursor;
  }
}
