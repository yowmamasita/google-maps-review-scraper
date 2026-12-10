import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeReview, noReviewsBody, pageBody, textResponse } from "../helpers/boq.js";

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));

vi.mock("../../src/client.js", () => ({
  createClient: () => ({ fetch: mockFetch }),
}));

import { scraper, ScrapeIncompleteError } from "../../src/index.js";
import type { ParsedReview } from "../../src/types.js";

const URL_ONE = "https://www.google.com/maps/place/x/data=!3m1!1s0xAAA:0xBBB!9z";

beforeEach(() => {
  mockFetch.mockReset();
});

describe("scraper pipeline (integration)", () => {
  it("runs the full pipeline against a fake HTTP client", async () => {
    mockFetch
      .mockResolvedValueOnce(textResponse(pageBody([makeReview({ 5: "a" })], "t1")))
      .mockResolvedValueOnce(textResponse(pageBody([makeReview({ 5: "b" })])));

    const result = (await scraper({
      url: URL_ONE,
      sort_type: "newest",
      pages: -1,
      clean: true,
    })) as ParsedReview[];

    expect(result.map(review => review.review_id)).toEqual(["a", "b"]);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("passes the built endpoint url to the client", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([makeReview()])));
    await scraper({ url: URL_ONE, sort_type: "highest_rating", pages: 1, clean: false });

    const calledUrl = mockFetch.mock.calls[0]![0] as string;
    expect(calledUrl).toContain("GetLocalBoqProxy");
    expect(calledUrl).toContain("reqpld=");
  });

  it("returns raw reviews when clean is false", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([makeReview()])));
    const result = await scraper({ url: URL_ONE, pages: 1, clean: false });
    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(1);
  });

  it("returns [] for a place without reviews", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(noReviewsBody()));
    expect(await scraper({ url: URL_ONE, clean: true })).toEqual([]);
  });

  it("rejects when the first page is not a review payload", async () => {
    mockFetch.mockResolvedValueOnce(textResponse("[]"));
    await expect(scraper({ url: URL_ONE, clean: true })).rejects.toBeInstanceOf(ScrapeIncompleteError);
  });

  it("resumes from the cursor of a failed run without refetching earlier pages", async () => {
    const noWait = { sleep: async () => {}, attempts: 2 };
    mockFetch
      .mockResolvedValueOnce(textResponse(pageBody([makeReview({ 5: "a" })], "t1")))
      .mockRejectedValueOnce(new Error("impit error: Request timeout (30000 ms) exceeded."))
      .mockRejectedValueOnce(new Error("impit error: Request timeout (30000 ms) exceeded."));

    const error = await scraper({ url: URL_ONE, sort_type: "newest", clean: true, retry: noWait }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScrapeIncompleteError);
    const { cursor, reviews } = error as ScrapeIncompleteError;
    expect((reviews as ParsedReview[]).map(review => review.review_id)).toEqual(["a"]);
    expect(cursor).toBe("t1");

    mockFetch.mockResolvedValueOnce(textResponse(pageBody([makeReview({ 5: "b" })])));
    const rest = (await scraper({ url: URL_ONE, sort_type: "newest", clean: true, cursor, retry: noWait })) as ParsedReview[];
    expect(rest.map(review => review.review_id)).toEqual(["b"]);
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });
});
