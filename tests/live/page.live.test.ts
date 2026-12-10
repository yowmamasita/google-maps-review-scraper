import { beforeAll, describe, expect, it } from "vitest";
import { fetchReviewPage, type ReviewItem, type ReviewPage, type ReviewPageRequest } from "../../src/index.js";
import { LIVE_PLACE_URL } from "../helpers/live.js";

/**
 * Live tests for the page-at-a-time fetcher. Three requests in total, one after
 * another: the first page, the second page (via the first page's cursor, in a
 * new client, as a resumed job would), and the first page again with
 * `stop_at_external_id`. `LIVE_PAGE_PLACE_URL` overrides the place.
 */
const PLACE_URL = process.env.LIVE_PAGE_PLACE_URL ?? LIVE_PLACE_URL;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

function itemProblems(item: ReviewItem): string[] {
  const problems: string[] = [];
  const id = item.external_id;
  if (item.platform !== "google") problems.push(`${id}: platform ${item.platform}`);
  if (!id) problems.push("empty external_id");
  if (item.rating !== null && !(item.rating >= 1 && item.rating <= 5)) problems.push(`${id}: rating ${item.rating}`);
  if (!item.published_at || !ISO_UTC.test(item.published_at)) problems.push(`${id}: published_at ${item.published_at}`);
  if (typeof item.text !== "string") problems.push(`${id}: text is not a string`);
  if (item.url !== null && !item.url.startsWith("https://www.google.com/maps/reviews/")) problems.push(`${id}: url ${item.url}`);
  if (item.author.ref !== null && !/^\d+$/.test(item.author.ref)) problems.push(`${id}: author.ref ${item.author.ref}`);
  if (item.raw_language !== null && !/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(item.raw_language)) {
    problems.push(`${id}: raw_language ${item.raw_language}`);
  }
  for (const url of item.media) if (!url.startsWith("http")) problems.push(`${id}: media ${url}`);
  return problems;
}

/** Fetch one page, logging its size, duration and any retries. */
async function timed(label: string, request: ReviewPageRequest): Promise<ReviewPage> {
  const started = Date.now();
  let retries = 0;
  const page = await fetchReviewPage({ ...request, retry: { onRetry: () => void retries++ } });
  console.info(
    `${label}: ${page.items.length} items, next_cursor ${page.next_cursor ? "set" : "null"}, ` +
      `${Date.now() - started} ms, ${retries} retries`,
  );
  return page;
}

describe("fetchReviewPage (live)", () => {
  let first: ReviewPage;
  let second: ReviewPage;

  beforeAll(async () => {
    first = await timed("page 1", { platform: "google", target: { url: PLACE_URL }, cursor: null });
    second = await timed("page 2", { target: { url: PLACE_URL }, cursor: first.next_cursor });
  });

  it("returns one page in the contract shape", () => {
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.items.length).toBeLessThanOrEqual(20);
    expect(first.reported_total).toBeNull();
    expect(first.fetched_at).toMatch(ISO_UTC);
    expect(typeof first.next_cursor).toBe("string");
    const problems = [...first.items, ...second.items].flatMap(itemProblems);
    expect(problems, `Item contract changed:\n${problems.join("\n")}`).toEqual([]);
  });

  it("sorts newest first and continues from the cursor without overlap", () => {
    const times = [...first.items, ...second.items].map(item => Date.parse(item.published_at!));
    expect(times.every((time, index) => index === 0 || time <= times[index - 1]!)).toBe(true);
    const firstIds = new Set(first.items.map(item => item.external_id));
    expect(second.items.length).toBeGreaterThan(0);
    expect(second.items.some(item => firstIds.has(item.external_id))).toBe(false);
  });

  it("finds the language code when reviews have text", () => {
    // The language sits at a fixed index; if Google moves it, every item loses it.
    const withText = [...first.items, ...second.items].filter(item => item.text.length > 0);
    if (withText.length === 0) return;
    expect(withText.some(item => item.raw_language !== null)).toBe(true);
  });

  it("stops at a known review id", async () => {
    const known = first.items[2] ?? first.items.at(-1)!;
    const expected = first.items.findIndex(item => item.external_id === known.external_id);
    const page = await timed("page 1 with stop_at", {
      target: { url: PLACE_URL },
      stop_at_external_id: known.external_id,
    });
    expect(page.items.map(item => item.external_id)).toEqual(first.items.slice(0, expected).map(item => item.external_id));
    expect(page.next_cursor).toBeNull();
  });
});
