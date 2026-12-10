import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liveShapedReview, noReviewsBody, noWait, pageBody, statusResponse, textResponse } from "../helpers/boq.js";

const { mockFetch, mockCreateClient } = vi.hoisted(() => {
  const mockFetch = vi.fn();
  return { mockFetch, mockCreateClient: vi.fn(() => ({ fetch: mockFetch })) };
});

vi.mock("../../src/client.js", () => ({ createClient: mockCreateClient }));

import { fetchReviewPage, resolvePlaceId } from "../../src/page.js";
import { PageFetchError } from "../../src/errors.js";

const PLACE_ID = "0x2e69f431d9cebd21:0x46bb7945db779a67";
const PLACE_URL = `https://www.google.com/maps/place/x/@-6.18,106.82,17z/data=!4m6!3m5!1s${PLACE_ID}!8m2!3d-6.18!4d106.82`;

function review(id: string): unknown[] {
  return liveShapedReview({ 5: id });
}

/** The decoded `reqpld` of the n-th request. */
function requestPayload(call: number): unknown[] {
  const url = new URL(mockFetch.mock.calls[call]![0] as string);
  return JSON.parse(url.searchParams.get("reqpld")!) as unknown[];
}

beforeEach(() => {
  mockFetch.mockReset();
  mockCreateClient.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("fetchReviewPage", () => {
  it("fetches the first page newest first and returns the contract shape", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([review("a"), review("b")], "next-1")));

    const page = await fetchReviewPage({ platform: "google", target: { place_id: PLACE_ID }, cursor: null });

    expect(page).toMatchObject({ next_cursor: "next-1", reported_total: null, fetched_at: "2026-12-10T12:00:00.000Z" });
    expect(page.items.map(item => item.external_id)).toEqual(["a", "b"]);
    expect(page.items[0]).toMatchObject({ platform: "google", raw_language: "id", author: { ref: "101180576087812438471" } });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0]![1]).toEqual({ timeout: 30_000 });
    // Sort order 2 is "newest"; the place id is in the request.
    expect(JSON.stringify(requestPayload(0))).toContain(`[null,2,null,null,null,null,null,null,null,10,null,["${PLACE_ID}"]]`);
  });

  it("sends the cursor as the page token and returns the next one", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([review("c")], "next-2")));
    const page = await fetchReviewPage({ target: { url: PLACE_URL }, cursor: "next-1" });
    expect(page.next_cursor).toBe("next-2");
    expect(JSON.stringify(requestPayload(0))).toContain('"next-1"');
  });

  it("returns a null cursor on the last page and when the token repeats", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([review("z")])));
    expect((await fetchReviewPage({ target: { place_id: PLACE_ID }, cursor: "last" })).next_cursor).toBeNull();

    mockFetch.mockResolvedValueOnce(textResponse(pageBody([review("z")], "same")));
    expect((await fetchReviewPage({ target: { place_id: PLACE_ID }, cursor: "same" })).next_cursor).toBeNull();
  });

  it("returns only the items before stop_at_external_id and ends the run", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([review("new1"), review("new2"), review("known"), review("old")], "next")));
    const page = await fetchReviewPage({ target: { place_id: PLACE_ID }, stop_at_external_id: "known" });
    expect(page.items.map(item => item.external_id)).toEqual(["new1", "new2"]);
    expect(page.next_cursor).toBeNull();
  });

  it("returns no items when the newest review is already known", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([review("known"), review("old")], "next")));
    const page = await fetchReviewPage({ target: { place_id: PLACE_ID }, stop_at_external_id: "known" });
    expect(page).toMatchObject({ items: [], next_cursor: null });
  });

  it("returns the whole page when stop_at_external_id is not on it", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([review("a"), review("b")], "next")));
    const page = await fetchReviewPage({ target: { place_id: PLACE_ID }, stop_at_external_id: "elsewhere" });
    expect(page.items).toHaveLength(2);
    expect(page.next_cursor).toBe("next");
  });

  it("skips raw entries that cannot be parsed", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(pageBody([review("a"), [1, 2], "junk"])));
    const page = await fetchReviewPage({ target: { place_id: PLACE_ID } });
    expect(page.items.map(item => item.external_id)).toEqual(["a"]);
  });

  it("returns an empty last page for a place without reviews", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(noReviewsBody()));
    expect(await fetchReviewPage({ target: { place_id: PLACE_ID } })).toMatchObject({ items: [], next_cursor: null });
  });

  it("fails without retrying when the first page is neither reviews nor the no-reviews shape", async () => {
    mockFetch.mockResolvedValueOnce(textResponse("[]"));
    const error = (await fetchReviewPage({ target: { place_id: PLACE_ID }, retry: noWait() }).catch(
      (e: unknown) => e,
    )) as PageFetchError;
    expect(error).toMatchObject({ name: "PageFetchError", attempts: 1, retryable: false, status: null, cursor: null });
    expect(error.message).toMatch(/Response has no review list/);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("retries transient failures before succeeding", async () => {
    mockFetch
      .mockRejectedValueOnce(new Error("impit error: Request timeout (30000 ms) exceeded."))
      .mockResolvedValueOnce(statusResponse(429, "Too Many Requests"))
      .mockResolvedValueOnce(statusResponse(502, "Bad Gateway"))
      .mockResolvedValueOnce(textResponse(pageBody([review("a")], "next")));
    const onRetry = vi.fn();
    const page = await fetchReviewPage({ target: { place_id: PLACE_ID }, cursor: "c1", retry: noWait({ onRetry }) });
    expect(page.items).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(4);
    expect(onRetry).toHaveBeenCalledTimes(3);
  });

  it("throws a PageFetchError carrying the cursor after the last attempt", async () => {
    mockFetch.mockResolvedValue(statusResponse(503, "Service Unavailable"));
    const error = (await fetchReviewPage({
      target: { place_id: PLACE_ID },
      cursor: "c7",
      retry: noWait({ attempts: 3 }),
    }).catch((e: unknown) => e)) as PageFetchError;
    expect(error).toBeInstanceOf(PageFetchError);
    expect(error).toMatchObject({ attempts: 3, status: 503, retryable: true, cursor: "c7" });
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("fails when a later page has the no-reviews shape", async () => {
    mockFetch.mockResolvedValueOnce(textResponse(noReviewsBody()));
    const error = (await fetchReviewPage({ target: { place_id: PLACE_ID }, cursor: "c2", retry: noWait() }).catch(
      (e: unknown) => e,
    )) as PageFetchError;
    expect(error).toMatchObject({ name: "PageFetchError", retryable: false, cursor: "c2" });
  });

  it("fails without retrying when a later page has no review list", async () => {
    mockFetch.mockResolvedValueOnce(textResponse("[]"));
    const error = (await fetchReviewPage({ target: { place_id: PLACE_ID }, cursor: "c2", retry: noWait() }).catch(
      (e: unknown) => e,
    )) as PageFetchError;
    expect(error).toMatchObject({ name: "PageFetchError", attempts: 1, retryable: false, status: null, cursor: "c2" });
    expect(error.message).toMatch(/Response has no review list/);
  });

  it("forwards the proxy configuration", async () => {
    mockFetch.mockResolvedValue(textResponse(pageBody([])));
    await fetchReviewPage({ target: { place_id: PLACE_ID }, proxy: { proxyUrl: "http://proxy:8080", ignoreTls: true } });
    expect(mockCreateClient).toHaveBeenLastCalledWith({ proxy: { url: "http://proxy:8080", tls: true } });
    await fetchReviewPage({ target: { place_id: PLACE_ID } });
    expect(mockCreateClient).toHaveBeenLastCalledWith({ proxy: { url: undefined, tls: false } });
  });

  it("rejects other platforms", async () => {
    await expect(
      fetchReviewPage({ platform: "facebook" as never, target: { place_id: PLACE_ID } }),
    ).rejects.toThrow(/Unsupported platform: facebook/);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("resolvePlaceId", () => {
  it("accepts a place id, preferring it over the url", () => {
    expect(resolvePlaceId({ place_id: PLACE_ID })).toBe(PLACE_ID);
    expect(resolvePlaceId({ place_id: PLACE_ID, url: "https://www.google.com/maps/place/x/data=!1s0x1:0x2!" })).toBe(PLACE_ID);
  });

  it("extracts the place id from a Maps url", () => {
    expect(resolvePlaceId({ place_id: null, url: PLACE_URL })).toBe(PLACE_ID);
  });

  it("rejects malformed targets", () => {
    expect(() => resolvePlaceId({ place_id: "ChIJN1t_tDeuEmsRUsoyG83frY4" })).toThrow(/Invalid place_id/);
    expect(() => resolvePlaceId({ url: "https://example.com/maps/place/x" })).toThrow(/Invalid host/);
    expect(() => resolvePlaceId({ url: "https://www.google.com/maps/place/x" })).toThrow(/Invalid URL/);
    expect(() => resolvePlaceId({ handle: "@someone" })).toThrow(/needs a place_id or a url/);
  });
});
