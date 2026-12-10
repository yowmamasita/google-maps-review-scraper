import { describe, expect, it, vi } from "vitest";
import { backoffDelay, isRetryable, withRetry } from "../../src/retry.js";
import { HttpStatusError, PageFetchError, ResponseFormatError } from "../../src/errors.js";
import { noWait } from "../helpers/boq.js";

describe("isRetryable", () => {
  it("retries network errors, timeouts, 429 and 5xx", () => {
    expect(isRetryable(new Error("impit error: Request timeout (30000 ms) exceeded."))).toBe(true);
    expect(isRetryable("string failure")).toBe(true);
    expect(isRetryable(new HttpStatusError(429, "Too Many Requests"))).toBe(true);
    expect(isRetryable(new HttpStatusError(500, "Internal Server Error"))).toBe(true);
    expect(isRetryable(new HttpStatusError(503, "Service Unavailable"))).toBe(true);
  });

  it("does not retry other client errors or malformed responses", () => {
    expect(isRetryable(new HttpStatusError(400, "Bad Request"))).toBe(false);
    expect(isRetryable(new HttpStatusError(404, "Not Found"))).toBe(false);
    expect(isRetryable(new ResponseFormatError("bad"))).toBe(false);
  });
});

describe("backoffDelay", () => {
  it("doubles per attempt, caps at the maximum and jitters the upper half", () => {
    expect(backoffDelay(1, 1000, 30_000, () => 0)).toBe(500);
    expect(backoffDelay(1, 1000, 30_000, () => 0.5)).toBe(750);
    expect(backoffDelay(3, 1000, 30_000, () => 0)).toBe(2000);
    expect(backoffDelay(10, 1000, 30_000, () => 0)).toBe(15_000);
    expect(backoffDelay(10, 1000, 30_000, () => 0.5)).toBe(22_500);
  });
});

describe("withRetry", () => {
  it("returns the first success and passes the timeout to each attempt", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error("reset")).mockResolvedValueOnce("ok");
    const onRetry = vi.fn();
    const sleep = vi.fn(async () => {});
    await expect(withRetry(fn, { timeoutMs: 1234, onRetry, sleep, random: () => 0, baseDelayMs: 100 })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenCalledWith(1234);
    expect(sleep).toHaveBeenCalledWith(50);
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ attempt: 1, delayMs: 50 }));
  });

  it("waits longer before each further attempt", async () => {
    const sleep = vi.fn(async () => {});
    const fn = vi.fn().mockRejectedValue(new HttpStatusError(503, "Service Unavailable"));
    await expect(withRetry(fn, { attempts: 4, sleep, random: () => 0 }, "tok")).rejects.toBeInstanceOf(PageFetchError);
    expect(sleep.mock.calls.map(call => (call as unknown[])[0])).toEqual([500, 1000, 2000]);
  });

  it("throws a typed error with the attempt count, status and cursor", async () => {
    const fn = vi.fn().mockRejectedValue(new HttpStatusError(429, "Too Many Requests"));
    const error = (await withRetry(fn, noWait({ attempts: 3 }), "tok").catch((e: unknown) => e)) as PageFetchError;
    expect(error).toBeInstanceOf(PageFetchError);
    expect(error.name).toBe("PageFetchError");
    expect(error).toMatchObject({ attempts: 3, status: 429, retryable: true, cursor: "tok" });
    expect(error.message).toBe("Page fetch failed after 3 attempt(s): Failed to fetch: 429 Too Many Requests");
    expect(error.cause).toBeInstanceOf(HttpStatusError);
  });

  it("gives up at once on a permanent failure", async () => {
    const fn = vi.fn().mockRejectedValue(new HttpStatusError(404, "Not Found"));
    const error = (await withRetry(fn, noWait()).catch((e: unknown) => e)) as PageFetchError;
    expect(fn).toHaveBeenCalledTimes(1);
    expect(error).toMatchObject({ attempts: 1, status: 404, retryable: false, cursor: null });
  });

  it("reports non-Error failures and a missing status", async () => {
    const fn = vi.fn().mockRejectedValue("string failure");
    const error = (await withRetry(fn, noWait({ attempts: 0 })).catch((e: unknown) => e)) as PageFetchError;
    expect(fn).toHaveBeenCalledTimes(1);
    expect(error).toMatchObject({ attempts: 1, status: null, retryable: true });
    expect(error.message).toBe("Page fetch failed after 1 attempt(s): string failure");
  });

  it("uses real timers and Math.random by default", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error("reset")).mockResolvedValueOnce("ok");
    await expect(withRetry(fn, { baseDelayMs: 1 })).resolves.toBe("ok");
    await expect(withRetry(async () => "direct")).resolves.toBe("direct");
  });
});
