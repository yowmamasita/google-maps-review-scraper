import { describe, expect, it } from "vitest";
import { paginateReviews } from "../../src/utils.js";
import { PageFetchError, ScrapeIncompleteError } from "../../src/errors.js";
import type { ParsedReview } from "../../src/types.js";
import { asClient, clientOf, noReviewsBody, noWait, pageBody, textResponse, validReview } from "../helpers/boq.js";

describe("paginateReviews", () => {
  it("rejects with no reviews when the first page cannot be parsed", async () => {
    const client = clientOf(textResponse("[]"));
    const error = await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: -1,
      clean: false,
      client: asClient(client),
      retry: noWait(),
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScrapeIncompleteError);
    expect((error as ScrapeIncompleteError).reviews).toEqual([]);
    expect((error as ScrapeIncompleteError).cursor).toBeNull();
  });

  it("returns an empty array for a place without reviews", async () => {
    const client = clientOf(textResponse(noReviewsBody()));
    expect(
      await paginateReviews({
        placeId: "p",
        sortOrder: 1,
        pages: -1,
        clean: false,
        client: asClient(client),
      }),
    ).toEqual([]);
  });

  it("returns a single page when there is no next token", async () => {
    const client = clientOf(textResponse(pageBody([1, 2, 3])));
    expect(
      await paginateReviews({
        placeId: "p",
        sortOrder: 1,
        pages: 5,
        clean: false,
        client: asClient(client),
      }),
    ).toEqual([1, 2, 3]);
  });

  it("returns after a single page when pages is 1", async () => {
    const client = clientOf(textResponse(pageBody([1, 2], "t1")));
    expect(
      await paginateReviews({
        placeId: "p",
        sortOrder: 1,
        pages: 1,
        clean: false,
        client: asClient(client),
      }),
    ).toEqual([1, 2]);
  });

  it("parses the output when clean is true", async () => {
    const client = clientOf(textResponse(pageBody([validReview()])));
    const result = (await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: 1,
      clean: true,
      client: asClient(client),
    })) as ParsedReview[];
    expect(result).toHaveLength(1);
    expect(result[0]!.review_id).toBe("r1");
  });

  it("parses the final result when clean is true across multiple pages", async () => {
    const client = clientOf(
      textResponse(pageBody([validReview()], "t1")),
      textResponse(pageBody([validReview()])),
    );
    const result = (await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: 5,
      clean: true,
      client: asClient(client),
    })) as ParsedReview[];
    expect(result).toHaveLength(2);
  });

  it("paginates through every page and stops at the end", async () => {
    const client = clientOf(
      textResponse(pageBody([1], "t1")),
      textResponse(pageBody([2], "t2")),
      textResponse(pageBody([3], "t3")),
      textResponse(pageBody([4])),
    );
    const result = await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: -1,
      clean: false,
      client: asClient(client),
    });
    expect(result).toEqual([1, 2, 3, 4]);
    expect(client.fetch).toHaveBeenCalledTimes(4);
  });

  it("throws with the partial result when a later page cannot be parsed", async () => {
    const client = clientOf(textResponse(pageBody([1], "t1")), textResponse("[]"));
    const error = await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: -1,
      clean: false,
      client: asClient(client),
      retry: noWait(),
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScrapeIncompleteError);
    expect((error as ScrapeIncompleteError).reviews).toEqual([1]);
    expect((error as ScrapeIncompleteError).cursor).toBe("t1");
    // A shape change is permanent, so it is not retried.
    expect(client.fetch).toHaveBeenCalledTimes(2);
  });

  it("stops when the next token repeats", async () => {
    const client = clientOf(
      textResponse(pageBody([1], "t1")),
      textResponse(pageBody([2], "t1")),
    );
    expect(
      await paginateReviews({
        placeId: "p",
        sortOrder: 1,
        pages: -1,
        clean: false,
        client: asClient(client),
      }),
    ).toEqual([1, 2]);
  });

  it("retries a failed page and carries on", async () => {
    const client = clientOf(
      textResponse(pageBody([1], "t1")),
      new Error("impit error: Request timeout (30000 ms) exceeded."),
      textResponse("busy", false),
      textResponse(pageBody([2])),
    );
    const result = await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: -1,
      clean: false,
      client: asClient(client),
      retry: noWait(),
    });
    expect(result).toEqual([1, 2]);
    expect(client.fetch).toHaveBeenCalledTimes(4);
  });

  it("throws a resumable error once a page runs out of attempts", async () => {
    const client = clientOf(textResponse(pageBody([validReview("a")], "t1")), new Error("boom"), new Error("boom"));
    const error = await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: -1,
      clean: true,
      client: asClient(client),
      retry: noWait({ attempts: 2 }),
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ScrapeIncompleteError);
    const incomplete = error as ScrapeIncompleteError;
    expect((incomplete.reviews as ParsedReview[]).map(review => review.review_id)).toEqual(["a"]);
    expect(incomplete.cursor).toBe("t1");
    expect(incomplete.message).toMatch(/^Scraper Error: stopped after 1 reviews: Page fetch failed after 2 attempt\(s\): boom/);
    expect(incomplete.cause).toBeInstanceOf(PageFetchError);
  });

  it("reports a null cursor when the first page fails", async () => {
    const client = clientOf(textResponse("nope", false));
    const error = await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: -1,
      clean: false,
      client: asClient(client),
      retry: noWait({ attempts: 1 }),
    }).catch((e: unknown) => e);
    expect((error as ScrapeIncompleteError).cursor).toBeNull();
    expect((error as ScrapeIncompleteError).reviews).toEqual([]);
  });

  it("resumes from a given cursor", async () => {
    const client = clientOf(textResponse(pageBody([3], "t3")), textResponse(pageBody([4])));
    const result = await paginateReviews({
      placeId: "p",
      sortOrder: 2,
      pages: -1,
      clean: false,
      client: asClient(client),
      cursor: "t2",
    });
    expect(result).toEqual([3, 4]);
    const firstUrl = decodeURIComponent(client.fetch.mock.calls[0]![0] as string);
    expect(firstUrl).toContain('"t2"');
  });

  it("trims the collected reviews to the requested page count", async () => {
    const reviews = Array.from({ length: 25 }, (_, index) => index);
    const client = clientOf(textResponse(pageBody(reviews, "t1")));
    const result = await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: 2,
      clean: false,
      client: asClient(client),
    });
    expect(result).toHaveLength(20);
    expect(result).toEqual(reviews.slice(0, 20));
  });

  it("does not trim when the collected count is within the page limit", async () => {
    const client = clientOf(textResponse(pageBody([1, 2, 3], "t1")), textResponse(pageBody([4])));
    const result = await paginateReviews({
      placeId: "p",
      sortOrder: 1,
      pages: 5,
      clean: false,
      client: asClient(client),
    });
    expect(result).toEqual([1, 2, 3, 4]);
  });
});
