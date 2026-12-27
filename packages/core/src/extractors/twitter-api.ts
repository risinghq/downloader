import { BlockedError, NetworkError, ParseError } from "../errors.ts";
import { http_get, http_post } from "../http.ts";
import type { ResolveOptions } from "../types.ts";

// api.x.com accepts only the web app's public bearer token. Guest tokens, from
// /1.1/guest/activate.json, get a Relay node stub for every tweet lookup — X
// serves tweet data to signed-in sessions only, so the cookies of a signed-in
// account (auth_token and ct0) are the usable credentials.
const API = "https://api.x.com";
const ORIGIN = "https://x.com";
const BEARER =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Persisted query ids change with every x-web deploy. The map below is the
// fallback; query_id() re-resolves them from the site's own chunks when a call
// fails validation, so a deploy rotates them without a downloader release.
const QUERY_IDS: Record<string, string> = {
  TweetDetail: "BD36lCQN4CoTHK5ZsMy-Ug",
};

// The variables and features of a TweetDetail call, matching what the web app
// sends for a signed-out focal tweet. The __relay_internal__pv__ entries are
// feature flags Relay computes client-side; false matches a guest.
const DETAIL_VARIABLES = {
  referrer: "tweet",
  with_rux_injections: false,
  rankingMode: "Relevance",
  includePromotedContent: false,
  withFocalTweet: true,
  withCommunity: true,
  withQuickPromoteEligibilityTweetFields: false,
  withBirdwatchNotes: true,
  withVoice: true,
  withV2Timeline: false,
  __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetcomponentssupplementaryframeenabledrelayprovider: false,
  __relay_internal__pv__replydownvoteenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetcomponentspostctapostctafetchenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetcomponentsgrokanalyzepostrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestranslationgroktranslatedpostenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestranslationnoteautotranslationenabledrelayprovider: false,
  __relay_internal__pv__brandpartnerlabelenabledrelayprovider: false,
  __relay_internal__pv__brandpartnerreviewenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetcomponentsmediavideochaptersfetchenabledrelayprovider: false,
  __relay_internal__pv__brandpartnertaggingenabledrelayprovider: false,
  __relay_internal__pv__composerv2enabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetliveeventpostcontextliveeventpostcontextenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetsportspostcontextenabledrelayprovider: false,
  __relay_internal__pv__timelineuserbioautotranslationrelayprovider: false,
};

const DETAIL_FEATURES = {
  creator_subscriptions_tweet_preview_api_enabled: true,
  c9s_tweet_anatomy_moderator_badge_enabled: true,
  tweetypie_unmention_optimization_enabled: true,
  responsive_web_edit_tweet_api_enabled: true,
  graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
  view_counts_everywhere_api_enabled: true,
  longform_notetweets_consumption_enabled: true,
  responsive_web_twitter_article_tweet_consumption_enabled: true,
  tweet_awards_web_tipping_enabled: false,
  freedom_of_speech_not_reach_fetch_enabled: true,
  standardized_nudges_misinfo: true,
  tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
  rweb_video_timestamps_enabled: true,
  longform_notetweets_rich_text_read_enabled: true,
  longform_notetweets_inline_media_enabled: true,
  responsive_web_graphql_exclude_directive_enabled: true,
  verified_phone_label_enabled: false,
  responsive_web_media_download_video_enabled: false,
  responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
  responsive_web_graphql_timeline_navigation_enabled: true,
  responsive_web_enhance_cards_enabled: false,
  communities_web_enable_tweet_community_results_fetch: true,
  responsive_web_jetfuel_frame: true,
  rweb_tipjar_consumption_enabled: true,
};

export type TweetMedia = {
  type: "photo" | "video" | "animated_gif";
  // The best media URL for the type: an orig-size image or the mp4 with the
  // highest bitrate.
  url: string;
  thumbnail: string;
};

export type Tweet = {
  id: string;
  text: string;
  author: string;
  handle: string;
  timestamp: number | undefined;
  likes: number | undefined;
  replies: number | undefined;
  reposts: number | undefined;
  views: number | undefined;
  media: TweetMedia[];
};

function base_headers(options: ResolveOptions): Record<string, string> {
  return {
    "user-agent": USER_AGENT,
    authorization: `Bearer ${BEARER}`,
    "x-twitter-active-user": "yes",
    "x-twitter-client-language": "en",
    ...options.headers,
  };
}

// A guest token is valid for the process's life; mint one lazily. A failed
// mint clears the cache so a transient error does not reject every later call.
let guest_token: Promise<string> | undefined;

function get_guest_token(options: ResolveOptions): Promise<string> {
  const token = (async () => {
    const response = await http_post(`${API}/1.1/guest/activate.json`, "", {
      ...options,
      headers: base_headers(options),
    });
    const body = (await response.json()) as { guest_token?: string };
    if (!body.guest_token) {
      throw new BlockedError("X refused a guest token");
    }
    return body.guest_token;
  })();
  guest_token = token;
  token.catch(() => {
    if (guest_token === token) guest_token = undefined;
  });
  return token;
}

function session_headers(
  cookies: Record<string, string>,
  options: ResolveOptions,
): Record<string, string> {
  const jar = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return {
    ...base_headers(options),
    cookie: jar,
    "x-csrf-token": cookies["ct0"] ?? "",
    "x-twitter-auth-type": "OAuth2Session",
    origin: ORIGIN,
    referer: `${ORIGIN}/`,
  };
}

// Every chunk of x-web ships its Relay ops as params:{id,name}; scanning the
// status page's chunks re-resolves a query id after a deploy rotates it.
let resolved_ids: Record<string, string> | undefined;

async function scan_query_ids(
  options: ResolveOptions,
): Promise<Record<string, string>> {
  const html = await (
    await http_get(`${ORIGIN}/x/status/1`, {
      ...options,
      headers: { "user-agent": USER_AGENT },
    })
  ).text();
  const assets = [
    ...html.matchAll(
      /https:\/\/abs\.twimg\.com\/x-web\/x-web\/(?:assets|entry-client[^/]*)\/[a-z0-9-]+\.js/g,
    ),
  ].map((match) => match[0]);

  const ids: Record<string, string> = {};
  await Promise.all(
    [...new Set(assets)].map(async (asset) => {
      const js = await (
        await http_get(asset, {
          ...options,
          headers: { "user-agent": USER_AGENT },
        })
      ).text();
      for (const match of js.matchAll(
        /params:\{id:`([a-zA-Z0-9_-]+)`,metadata:\{\},name:`([A-Za-z]+)`/g,
      )) {
        const [, id, name] = match;
        if (id && name) ids[name] = id;
      }
    }),
  );
  return ids;
}

async function query_id(
  operation: string,
  options: ResolveOptions,
  rescan: boolean,
): Promise<string> {
  // The chunk scan runs only after a call failed on a stale id; it costs
  // several MB of JS, so no healthy call pays for it.
  if (rescan) {
    resolved_ids = await scan_query_ids(options).catch(() => resolved_ids);
  }
  return resolved_ids?.[operation] ?? QUERY_IDS[operation] ?? operation;
}

const REFUSED = new Set([401, 403, 429]);
const RETRYABLE = new Set([400, 404, 422]);

async function graphql(
  operation: string,
  variables: Record<string, unknown>,
  features: Record<string, unknown>,
  headers: Record<string, string>,
  options: ResolveOptions,
  rescan = false,
): Promise<unknown> {
  const id = await query_id(operation, options, rescan);
  const url =
    `${API}/graphql/${id}/${operation}` +
    `?variables=${encodeURIComponent(JSON.stringify(variables))}` +
    `&features=${encodeURIComponent(JSON.stringify(features))}`;
  let body: { errors?: { message?: string }[] };
  try {
    body = (await (await http_get(url, { ...options, headers })).json()) as {
      errors?: { message?: string }[];
    };
  } catch (e) {
    if (e instanceof NetworkError && e.statusCode !== undefined) {
      if (REFUSED.has(e.statusCode)) {
        throw new BlockedError("X refused the session", e.statusCode);
      }
      // A rotated query id answers 4xx; rescan the chunks once before failing.
      if (RETRYABLE.has(e.statusCode) && !rescan) {
        return graphql(operation, variables, features, headers, options, true);
      }
    }
    throw e;
  }
  if (body.errors?.length && !rescan) {
    return graphql(operation, variables, features, headers, options, true);
  }
  return body;
}

type RelayNode = { [key: string]: unknown };

function list_entries(body: unknown): RelayNode[] {
  const instructions = (
    body as {
      data?: {
        threaded_conversation_with_injections_v2?: {
          instructions?: RelayNode[];
        };
      };
    }
  )?.data?.threaded_conversation_with_injections_v2?.instructions;
  const entries: RelayNode[] = [];
  for (const instruction of instructions ?? []) {
    const items = (instruction as { entries?: RelayNode[] }).entries;
    if (items) entries.push(...items);
  }
  return entries;
}

function unwrap_tweet(result: RelayNode | undefined): RelayNode | undefined {
  let node = result;
  // TweetWithVisibilityResults wraps the tweet; a tombstone has no body.
  while (node && node["__typename"] !== "Tweet") {
    const inner =
      (node["tweet"] as RelayNode | undefined) ??
      (node["result"] as RelayNode | undefined);
    if (!inner) return node;
    node = inner;
  }
  return node;
}

// The conversation carries replies beside the focal tweet; only a rest_id
// match is the post the URL asked for.
function find_tweet(entries: RelayNode[], id: string): RelayNode | undefined {
  for (const entry of entries) {
    const result = (
      entry as {
        content?: {
          itemContent?: { tweet_results?: { result?: RelayNode } };
        };
      }
    ).content?.itemContent?.tweet_results?.result;
    const tweet = unwrap_tweet(result);
    if (!tweet || !tweet["legacy"]) continue;
    if (tweet["rest_id"] === id) return tweet;
  }
  return undefined;
}

function read_media(tweet: RelayNode): TweetMedia[] {
  const legacy = tweet["legacy"] as RelayNode;
  const media = (
    (legacy["extended_entities"] as RelayNode | undefined) ??
    (legacy["entities"] as RelayNode | undefined)
  )?.["media"] as RelayNode[] | undefined;

  return (media ?? []).flatMap((item): TweetMedia[] => {
    const kind = item["type"] as string;
    const image = item["media_url_https"] as string;
    if (kind === "photo") {
      return [{ type: "photo", url: `${image}?name=orig`, thumbnail: image }];
    }
    if (kind === "video" || kind === "animated_gif") {
      const variants = (
        (item["video_info"] as RelayNode | undefined)?.["variants"] as
          | { content_type?: string; bitrate?: number; url?: string }[]
          | undefined
      )?.filter((v) => v.content_type === "video/mp4" && v.url);
      const best = variants?.toSorted(
        (a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0),
      )[0];
      if (best?.url) {
        return [{ type: kind, url: best.url, thumbnail: image }];
      }
    }
    return [];
  });
}

function read_tweet(tweet: RelayNode): Tweet {
  const legacy = tweet["legacy"] as RelayNode;
  const author = (
    (tweet["core"] as RelayNode | undefined)?.["user_results"] as
      | RelayNode
      | undefined
  )?.["result"] as RelayNode | undefined;
  const authorLegacy = author?.["legacy"] as RelayNode | undefined;
  const views = (tweet["views"] as RelayNode | undefined)?.["count"];

  return {
    id: tweet["rest_id"] as string,
    text: (legacy["full_text"] as string) ?? "",
    handle: (authorLegacy?.["screen_name"] as string) ?? "",
    author: (authorLegacy?.["name"] as string) ?? "",
    timestamp: legacy["created_at"]
      ? Date.parse(legacy["created_at"] as string) / 1000
      : undefined,
    likes: legacy["favorite_count"] as number | undefined,
    replies: legacy["reply_count"] as number | undefined,
    reposts: legacy["retweet_count"] as number | undefined,
    views: typeof views === "string" ? Number(views) : undefined,
    media: read_media(tweet),
  };
}

// A guest's TweetDetail answers a node stub — entries carry only the Relay id,
// no legacy body — which is the signal to escalate to the saved session.
export async function fetch_tweet(
  id: string,
  options: ResolveOptions,
): Promise<Tweet> {
  const cookies = options.cookies;
  const signed_in = Boolean(cookies?.["auth_token"]);
  const headers = signed_in
    ? session_headers(cookies!, options)
    : {
        ...base_headers(options),
        "x-guest-token": await get_guest_token(options),
      };

  const body = await graphql(
    "TweetDetail",
    { focalTweetId: id, ...DETAIL_VARIABLES },
    DETAIL_FEATURES,
    headers,
    options,
  );

  const tweet = find_tweet(list_entries(body), id);
  if (!tweet) {
    if (!signed_in) {
      throw new BlockedError("X serves tweets to signed-in sessions only");
    }
    throw new ParseError(
      "Post not found or not visible to the session",
      "twitter",
    );
  }
  return read_tweet(tweet);
}

// The login flow's probe: the session is good when a public tweet resolves.
// Tweet 20 is the first tweet ever posted; it cannot be deleted.
export async function session_works(
  cookies: Record<string, string>,
  options: ResolveOptions = {},
): Promise<boolean> {
  try {
    await fetch_tweet("20", { ...options, cookies });
    return true;
  } catch (e) {
    if (e instanceof NetworkError && !(e instanceof BlockedError)) throw e;
    return false;
  }
}
