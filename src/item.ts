import boqParser from "./boqParser.js";
import { stringOrNull } from "./sharedParser.js";
import type { ReviewItem } from "./types.js";

/**
 * Fixed positions in the raw review array, observed on 10 Dec 2026 (49 elements).
 * The language code and the original text sit next to each other; the parser's
 * relative lookup only finds them when the review has a Q&A block, which is why
 * `ParsedReview.review.language` is null for most reviews, and short texts can come
 * back as the localized language name. Index 27 is the full text (28 is the
 * truncated one). The slots are used only when 26 holds a language code or "" and
 * 27 a string, so a layout change falls back to the parser.
 */
const LANGUAGE_INDEX = 26;
const TEXT_INDEX = 27;
const PERMALINK_INDEX = 12;

const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const CONTRIB_ID = /\/maps\/contrib\/(\d+)/;
const PERMALINK_PREFIX = "https://www.google.com/maps/reviews/";

/** Turn the `<br>` line breaks Google puts into review and reply text into newlines. */
function plainText(text: string): string {
  return text.replace(/<br\s*\/?>/gi, "\n");
}

/** The largest millisecond timestamp a `Date` can hold (8.64e15, in the year 275760). */
const MAX_DATE_MS = 8.64e15;

/**
 * Convert a millisecond Unix timestamp (number or numeric string) to ISO 8601 UTC.
 * Anything outside the `Date` range gives null rather than a RangeError, so one
 * bad review cannot fail its whole page.
 */
export function msToIso(value: unknown): string | null {
  const ms = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof ms !== "number" || !(ms > 0 && ms <= MAX_DATE_MS)) return null;
  return new Date(ms).toISOString();
}

/** Make protocol-relative image URLs absolute. */
function absoluteUrl(url: string): string {
  return url.startsWith("//") ? `https:${url}` : url;
}

/**
 * The stable contributor id (`/maps/contrib/<digits>`). Upstream labels the
 * avatar and contributor-page fields the wrong way round, so both are searched.
 */
function authorRef(author: unknown): string | null {
  if (!Array.isArray(author)) return null;
  for (const field of [author[2], author[1]]) {
    const match = typeof field === "string" ? field.match(CONTRIB_ID) : null;
    if (match?.[1]) return match[1];
  }
  return null;
}

/**
 * Map one raw BOQ review array to a VoC contract `ReviewItem`.
 *
 * @param raw The raw review array from the endpoint.
 * @returns The item, or `null` when the review cannot be parsed.
 */
export function toItem(raw: unknown): ReviewItem | null {
  if (!Array.isArray(raw)) return null;
  const parsed = boqParser([raw])[0];
  if (!parsed?.review_id) return null;

  // Google leaves the language slot "" when it detected none (rating-only reviews,
  // emoji, "Ok"), so an empty slot still counts as the fixed layout.
  const languageSlot = raw[LANGUAGE_INDEX];
  const textSlot = raw[TEXT_INDEX];
  const hasFixedLayout =
    typeof languageSlot === "string" &&
    (languageSlot === "" || LANGUAGE_CODE.test(languageSlot)) &&
    typeof textSlot === "string";
  const text = hasFixedLayout ? textSlot : parsed.review.text;
  const language = hasFixedLayout ? languageSlot : parsed.review.language;

  const permalink = raw[PERMALINK_INDEX];
  const rating = parsed.review.rating;

  return {
    platform: "google",
    external_id: parsed.review_id,
    parent_external_id: null,
    url: typeof permalink === "string" && permalink.startsWith(PERMALINK_PREFIX) ? permalink : null,
    text: plainText(text ?? ""),
    rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
    author: {
      name: stringOrNull(Array.isArray(raw[3]) ? raw[3][0] : null),
      ref: authorRef(raw[3]),
    },
    published_at: msToIso(parsed.time.published),
    // The reply time is only a localized relative string ("vor 1 Tag"), so it is not mapped.
    owner_reply: parsed.response?.text ? { text: plainText(parsed.response.text), published_at: null } : null,
    // The payload carries no like or reply counts for a review.
    engagement: null,
    media: (parsed.images ?? []).map(image => absoluteUrl(image.url)),
    raw_language: language || null,
  };
}
