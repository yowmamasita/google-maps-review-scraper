import { readFileSync } from "node:fs";
import { vi } from "vitest";
import type { RetryOptions } from "../../src/retry.js";

/**
 * The body Google returned on 10 Dec 2026 for a place without reviews (a
 * well-formed place id with nothing behind it), with the response headers
 * Google embeds in `data[0]` replaced by null.
 */
export function noReviewsBody(): string {
  return `)]}'\n${readFileSync(new URL("../fixtures/boq-no-reviews.json", import.meta.url), "utf8")}`;
}

/**
 * Shared builders for BOQ review/page fixtures used across the unit,
 * integration and live test suites.
 */

export const GOOGLE_SOURCE = ["Google", ["img"], null, null, 1];

/**
 * An element that exercises every branch of `_isImageCandidate`: non-array
 * items, arrays whose first entry is not a string, gstatic URLs, non-http
 * schemes, protocol-relative URLs, googleusercontent URLs and plain http URLs.
 */
export function imageElement(): unknown[] {
  return [
    123,
    [123],
    ["https://gstatic.com/x"],
    ["ftp://example.com/x"],
    ["//cdn.example.com/a", "caption", "//report", "img-1", 0.5],
    ["https://lh3.googleusercontent.com/a", "caption", "//report", "img-2", 0.5],
    ["http://example.com/a", "caption", "//report", "img-3", 0.5],
  ];
}

export function qaElement(): unknown[] {
  return [[["QUESTION_ID"], "Question", 2, null, null]];
}

/**
 * Build a syntactically valid BOQ review array. Indexes 7-9 are the language,
 * full text and short text relative to the QA anchor at index 11; index 12 is
 * the Google source object that anchors the end of the review.
 */
export function makeReview(overrides: Record<number, unknown> = {}): unknown[] {
  const review: unknown[] = [
    null,
    5,
    ["2 days ago", null, 1700000000000],
    ["Test User", "pic", "https://www.google.com/maps/contrib/123456789/reviews", 10, 2],
    [null, "1 day ago", "Thanks for visiting", null, "English", "translated", null, "English", 1, "report"],
    "review-1",
    imageElement(),
    "en",
    "Full review text",
    "Short text",
    null,
    qaElement(),
    GOOGLE_SOURCE,
  ];
  for (const [index, value] of Object.entries(overrides)) {
    review[Number(index)] = value;
  }
  return review;
}

/** A minimal review that still parses successfully. */
export function validReview(id = "r1"): unknown[] {
  return [
    null,
    5,
    ["2 days ago", null, 1],
    ["Name", "pic", "https://www.google.com/maps/contrib/1/reviews"],
    null,
    id,
    ["Google"],
  ];
}

/** Build the parsed `data` array shape consumed by `extractPage`. */
export function makePage(reviews: unknown[], nextToken?: string): unknown[] {
  const node: unknown[] = [null, null, reviews];
  if (nextToken !== undefined) node[6] = nextToken;
  const payload: unknown[] = new Array(11).fill(null);
  payload[10] = node;
  return [null, payload];
}

/** Build a raw JSON body shaped like the BOQ response consumed by `extractPage`. */
export function pageBody(reviews: unknown[], nextToken?: string): string {
  return JSON.stringify(makePage(reviews, nextToken));
}

export interface FakeResponse {
  ok: boolean;
  status: number;
  statusText: string;
  text: () => Promise<string>;
}

export function textResponse(body: string, ok = true): FakeResponse {
  return {
    ok,
    status: ok ? 200 : 500,
    statusText: ok ? "OK" : "Internal Server Error",
    text: async () => body,
  };
}

export function clientOf(...responses: Array<FakeResponse | Error>): { fetch: ReturnType<typeof vi.fn> } {
  const fetch = vi.fn();
  for (const response of responses) {
    if (response instanceof Error) fetch.mockRejectedValueOnce(response);
    else fetch.mockResolvedValueOnce(response);
  }
  return { fetch };
}

export function asClient(client: { fetch: ReturnType<typeof vi.fn> }): never {
  return client as never;
}

/** Retry options that never wait, so retry paths run instantly in tests. */
export function noWait(overrides: RetryOptions = {}): RetryOptions {
  return { sleep: async () => {}, random: () => 0, ...overrides };
}

/** A response with an arbitrary HTTP status. */
export function statusResponse(status: number, statusText = "Error"): FakeResponse {
  return { ok: status >= 200 && status < 300, status, statusText, text: async () => "" };
}

/**
 * A raw review laid out like the live endpoint returned it on 10 Dec 2026
 * (49 elements, German UI locale): language code at 26, original text at 27-28,
 * the localized language name and a machine translation at 36-41, the review
 * permalink at 12 and the photos at 14. No Q&A block at 30, which is the case
 * the relative parser handles badly.
 */
export function liveShapedReview(overrides: Record<number, unknown> = {}): unknown[] {
  const review: unknown[] = new Array(49).fill(null);
  review[1] = 4;
  review[2] = ["vor 1 Tag", 2, "1796771471895"];
  review[3] = [
    "Imam Mushlihin",
    "https://lh3.googleusercontent.com/a-/avatar=s64",
    "https://www.google.com/maps/contrib/101180576087812438471/reviews?hl=de-DE",
    13,
    3,
    [null, 1],
  ];
  review[4] = [null, "vor 1 Tag", "Dear Bapak/Ibu,<br>Terima kasih.", null, "Indonesisch", "Danke.", null, "Deutsch", 1, "https://www.google.com/local/content/rap/report?postId=x"];
  review[5] = "Ci9DQUlRQUNvZENodHljRjlv";
  review[10] = "https://www.google.com/local/content/rap/report?postId=Ci9DQUlRQUNvZENodHljRjlv";
  review[12] = "https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sCi9DQUlRQUNvZENodHljRjlv!2m1!1s0x0:0x46bb7945db779a67";
  review[14] = [["https://lh3.googleusercontent.com/grass-cs/photo-1", null, null, "photo-1"], ["//lh3.googleusercontent.com/grass-cs/photo-2", null, null, "photo-2"]];
  review[26] = "id";
  review[27] = "Enak";
  review[28] = "Enak";
  review[34] = 1;
  review[36] = "Indonesisch";
  review[37] = "Lecker und gut";
  review[38] = "Lecker und gut";
  review[41] = "Deutsch";
  review[43] = 1;
  review[44] = ["Google", [null, null, "https://www.gstatic.com/images/branding/product/1x/googleg_48dp.png"], null, null, 1];
  review[45] = 4;
  review[46] = 5;
  review[48] = [8114, "token", null, 3];
  for (const [index, value] of Object.entries(overrides)) {
    review[Number(index)] = value;
  }
  return review;
}
