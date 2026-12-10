import { describe, expect, it } from "vitest";
import { msToIso, toItem } from "../../src/item.js";
import { liveShapedReview, makeReview, validReview } from "../helpers/boq.js";

describe("toItem", () => {
  it("maps a live-shaped review into the contract item", () => {
    expect(toItem(liveShapedReview())).toEqual({
      platform: "google",
      external_id: "Ci9DQUlRQUNvZENodHljRjlv",
      parent_external_id: null,
      url: "https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sCi9DQUlRQUNvZENodHljRjlv!2m1!1s0x0:0x46bb7945db779a67",
      text: "Enak",
      rating: 4,
      author: { name: "Imam Mushlihin", ref: "101180576087812438471" },
      published_at: "2026-12-08T23:11:11.895Z",
      owner_reply: { text: "Dear Bapak/Ibu,\nTerima kasih.", published_at: null },
      engagement: null,
      media: [
        "https://lh3.googleusercontent.com/grass-cs/photo-1",
        "https://lh3.googleusercontent.com/grass-cs/photo-2",
      ],
      raw_language: "id",
    });
  });

  it("keeps the original text and language where the parser falls back to the translation", () => {
    // Without a Q&A block the parser scans for the first long string and lands
    // on the localized language name; the fixed slots avoid that.
    const item = toItem(liveShapedReview());
    expect(item!.text).not.toBe("Indonesisch");
    expect(item!.raw_language).toBe("id");
  });

  it("returns empty text and null language for a rating-only review", () => {
    const item = toItem(liveShapedReview({ 26: "", 27: "", 28: "", 36: "", 37: "", 38: "", 41: "", 4: null, 14: null }));
    expect(item).toMatchObject({ text: "", raw_language: null, owner_reply: null, media: [] });
  });

  it("keeps a short text when Google detected no language", () => {
    const item = toItem(liveShapedReview({ 26: "", 27: "Ok", 28: "Ok", 36: "", 37: "", 38: "", 41: "" }));
    expect(item).toMatchObject({ text: "Ok", raw_language: null });
  });

  it("falls back to the parser when the text slot is not a string", () => {
    expect(toItem(liveShapedReview({ 27: null }))!.raw_language).toBeNull();
    expect(toItem(liveShapedReview({ 26: "Indonesisch" }))!.raw_language).toBeNull();
  });

  it("falls back to the parser when the language slot moves", () => {
    const item = toItem(makeReview());
    expect(item).toMatchObject({
      external_id: "review-1",
      text: "Full review text",
      raw_language: "en",
      url: null,
      author: { name: "Test User", ref: "123456789" },
      owner_reply: { text: "Thanks for visiting", published_at: null },
    });
    expect(item!.media).toEqual([
      "https://cdn.example.com/a",
      "https://lh3.googleusercontent.com/a",
      "http://example.com/a",
    ]);
  });

  it("finds the author id in either url field and tolerates missing ones", () => {
    const swapped = liveShapedReview({
      3: ["Name", "https://www.google.com/maps/contrib/42/reviews", "https://lh3.googleusercontent.com/a"],
    });
    expect(toItem(swapped)!.author).toEqual({ name: "Name", ref: "42" });

    expect(toItem(liveShapedReview({ 3: ["", 7, "no id here"] }))!.author).toEqual({ name: null, ref: null });
    expect(toItem(liveShapedReview({ 3: "not an array" }))!.author).toEqual({ name: null, ref: null });
  });

  it("nulls ratings outside 1 to 5 and unknown publish times", () => {
    expect(toItem(liveShapedReview({ 1: 0 }))!.rating).toBeNull();
    expect(toItem(liveShapedReview({ 1: 4.5 }))!.rating).toBeNull();
    expect(toItem(liveShapedReview({ 2: ["x", null, null] }))!.published_at).toBeNull();
    expect(toItem(liveShapedReview({ 2: ["x", null, "100000000000000000000"] }))!.published_at).toBeNull();
  });

  it("ignores a permalink that is not a review url and handles reviews without photos or text", () => {
    const item = toItem(liveShapedReview({ 12: "https://example.com/x" }));
    expect(item!.url).toBeNull();
    const noUrl = toItem(validReview());
    expect(noUrl!.media).toEqual([]);
    expect(noUrl!.text).toBe("");
  });

  it("returns null for entries that cannot be parsed or have no id", () => {
    expect(toItem("nope")).toBeNull();
    expect(toItem([1, 2])).toBeNull();
    expect(toItem(validReview(""))).toBeNull();
  });
});

describe("msToIso", () => {
  it("converts millisecond timestamps given as numbers or numeric strings", () => {
    expect(msToIso("1700000000000")).toBe("2023-11-14T22:13:20.000Z");
    expect(msToIso(1700000000000)).toBe("2023-11-14T22:13:20.000Z");
  });

  it("returns null for anything else", () => {
    expect(msToIso(null)).toBeNull();
    expect(msToIso("12a")).toBeNull();
    expect(msToIso(0)).toBeNull();
    expect(msToIso(Number.NaN)).toBeNull();
  });

  it("returns null outside the Date range instead of throwing", () => {
    expect(msToIso(8.64e15)).toBe("+275760-09-13T00:00:00.000Z");
    expect(msToIso(8.64e15 + 1)).toBeNull();
    expect(msToIso(1e20)).toBeNull();
    expect(msToIso("100000000000000000000")).toBeNull();
    expect(msToIso(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
