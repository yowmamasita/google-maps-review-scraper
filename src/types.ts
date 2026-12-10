import type { Impit } from "impit";
import type { CookieJar } from "tough-cookie";
import type { RetryOptions } from "./retry.js";

export enum SortEnum {
    "relevant" = 1,
    "newest" = 2,
    "highest_rating" = 3,
    "lowest_rating" = 4
}

export interface ParsedReview {
    review_id: string;
    time: { published: unknown | null; last_edited: unknown | null };
    author: { name: string; profile_url: string; url: string; id: string };
    review: { rating: number; text: string | null; language: string | null };
    images: Array<{
        id: string;
        url: string;
        size: { width: number; height: number };
        location: { friendly?: string; lat: number; long: number };
        caption: string | null;
    }> | null;
    source: string;
    response: { text: string | null; time: { published: unknown | null; last_edited: unknown | null } } | null;
}

type JsonValue =
    | string
    | number
    | boolean
    | null
    | JsonObject
    | JsonArray;

export type JsonArray = JsonValue[];

interface JsonObject {
    [key: string]: JsonValue;
};

export interface ProxyConfig {
    url: string | undefined,
    tls?: boolean
}

export interface HTTPClient {
    proxy: ProxyConfig
}

export interface RotateClientReturn {
    client: Impit,
    cookieJar: CookieJar
}

export interface RotateCookies {
    psid: string,
    psidts: string
}

export interface Validate {
    url: string,
    sort_type: string,
    pages: number,
    clean: boolean
}

export interface FetchReviewsParams {
    placeId: string;
    sortOrder: 1 | 2 | 3 | 4;
    client: Impit;
    paginationToken?: string;
    timeoutMs?: number;
}

export interface FetchRawPageParams {
    placeId: string;
    sortOrder: 1 | 2 | 3 | 4;
    client: Impit;
    token?: string;
    retry?: RetryOptions;
}

export interface RawPage {
    reviews: JsonArray;
    nextToken: string;
}

export interface PaginateReviewsParams {
    placeId: string;
    sortOrder: 1 | 2 | 3 | 4;
    pages: number;
    clean: boolean;
    client: Impit;
    cursor?: string | null;
    retry?: RetryOptions;
}

export interface Scraper {
    url: string;
    sort_type?: string;
    pages?: number;
    clean?: boolean;
    cookies?: Record<string, string> | undefined;
    proxy?: {
        proxyUrl?: string | undefined;
        ignoreTls?: boolean;
    }
    /** Page token to resume from, e.g. `ScrapeIncompleteError.cursor`. */
    cursor?: string | null;
    /** Retry tuning applied to every page. */
    retry?: RetryOptions;
}

/**
 * Request for `fetchReviewPage`, shaped like the VoC fetcher contract so the
 * contract JSON can be passed straight through. Only Google is supported.
 */
export interface ReviewPageRequest {
    platform?: "google";
    /** `place_id` (`0x...:0x...`) or a Maps place `url`; `place_id` wins when both are set. */
    target: { place_id?: string | null; url?: string | null; handle?: string | null };
    /** `next_cursor` of the previous page; null or absent for the first page. */
    cursor?: string | null;
    /** Stop before this review id: items before it are returned and `next_cursor` is null. */
    stop_at_external_id?: string | null;
    proxy?: { proxyUrl?: string | undefined; ignoreTls?: boolean };
    retry?: RetryOptions;
}

/** One review in the VoC contract shape. */
export interface ReviewItem {
    platform: "google";
    external_id: string;
    parent_external_id: null;
    url: string | null;
    text: string;
    rating: number | null;
    author: { name: string | null; ref: string | null };
    published_at: string | null;
    owner_reply: { text: string; published_at: string | null } | null;
    engagement: { likes: number; replies: number } | null;
    media: string[];
    raw_language: string | null;
}

/** One page of reviews in the VoC contract shape. */
export interface ReviewPage {
    items: ReviewItem[];
    next_cursor: string | null;
    reported_total: number | null;
    fetched_at: string;
}
