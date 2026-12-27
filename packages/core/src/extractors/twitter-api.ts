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
  UserByScreenName: "Gb-d6r0vxPOADdG62OEBpQ",
  UserTweets: "SXVCYB8XHSS25nzIljNtZA",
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
  url: string;
  text: string;
  author: string;
  handle: string;
  timestamp: number | undefined;
  likes: number | undefined;
  replies: number | undefined;
  reposts: number | undefined;
  views: number | undefined;
  media: TweetMedia[];
  // The tweet this one embeds, when the post quotes another post.
  quoted: Tweet | undefined;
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

// Every chunk of x-web ships its Relay ops as params:{id,name} and names its
// lazy siblings as "assets/<hash>.js". Walking that graph from a status page
// and a profile page reaches every op the app can call — a probe exhausted it
// at ~200 chunks — so a deploy rotates query ids without a downloader release.
let resolved_ids: Record<string, string> | undefined;

const CHUNK_LIMIT = 220;

async function scan_query_ids(
  options: ResolveOptions,
  headers: Record<string, string>,
): Promise<Record<string, string>> {
  const queue: string[] = [];
  const seen = new Set<string>();
  const ids: Record<string, string> = {};

  // A page or chunk that fails is skipped: the scan is a fallback, not the
  // feature the caller asked for.
  for (const page of [`${ORIGIN}/x/status/1`, `${ORIGIN}/x`]) {
    const html = await http_get(page, { ...options, headers })
      .then((response) => response.text())
      .catch(() => "");
    for (const match of html.matchAll(
      /https:\/\/abs\.twimg\.com\/x-web\/x-web\/[a-z0-9-]+\/[a-z0-9.-]+\.js/g,
    )) {
      queue.push(match[0]);
    }
  }

  while (queue.length && seen.size < CHUNK_LIMIT) {
    const chunk = queue.shift()!;
    if (seen.has(chunk)) continue;
    seen.add(chunk);
    const js = await http_get(chunk, { ...options, headers })
      .then((response) => response.text())
      .catch(() => "");
    for (const match of js.matchAll(
      /params:\{id:`([a-zA-Z0-9_-]+)`,metadata:\{\},name:`([A-Za-z]+)`/g,
    )) {
      const [, id, name] = match;
      if (id && name) ids[name] = id;
    }
    for (const match of js.matchAll(
      /"(assets|entry-client[^/]*)\/[a-z0-9.-]+\.js"/g,
    )) {
      queue.push(`https://abs.twimg.com/x-web/x-web/${match[1]}`);
    }
  }
  return ids;
}

async function query_id(
  operation: string,
  options: ResolveOptions,
  headers: Record<string, string>,
  rescan: boolean,
): Promise<string> {
  // The chunk scan runs only after a call failed on a stale id; it costs
  // several MB of JS, so no healthy call pays for it. Session cookies ride
  // along: signed-in pages reference the bundles profile ops live in.
  if (rescan) {
    resolved_ids = await scan_query_ids(options, headers).catch(
      () => resolved_ids,
    );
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
  const id = await query_id(operation, options, headers, rescan);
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

// TweetDetail answers under data.threaded_conversation_with_injections_v2;
// a profile timeline answers under data.user.result.timeline_v2.timeline.
// Both carry instructions whose TimelineAddEntries holds the items.
function list_entries(body: unknown): RelayNode[] {
  const data = (body as { data?: RelayNode }).data;
  const timeline = ((data?.["threaded_conversation_with_injections_v2"] as
    | RelayNode
    | undefined) ??
    (
      (
        (data?.["user"] as RelayNode | undefined)?.["result"] as
          | RelayNode
          | undefined
      )?.["timeline_v2"] as RelayNode | undefined
    )?.["timeline"]) as RelayNode | undefined;
  const instructions = timeline?.["instructions"] as RelayNode[] | undefined;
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

// Every tweet the timeline entries carry, in display order: ancestors, the
// focal post, then the replies a conversation module nests one level deeper.
function list_tweets(entries: RelayNode[]): RelayNode[] {
  const tweets: RelayNode[] = [];
  const push = (itemContent: RelayNode | undefined) => {
    const result = (itemContent?.["tweet_results"] as RelayNode | undefined)?.[
      "result"
    ] as RelayNode | undefined;
    const tweet = unwrap_tweet(result);
    if (tweet && tweet["legacy"]) tweets.push(tweet);
  };
  for (const entry of entries) {
    const content = (entry as { content?: RelayNode }).content;
    push(content?.["itemContent"] as RelayNode | undefined);
    for (const item of (content?.["items"] as RelayNode[] | undefined) ?? []) {
      push(
        (item as { item?: RelayNode }).item?.["itemContent"] as
          | RelayNode
          | undefined,
      );
    }
  }
  return tweets;
}

// The conversation carries replies beside the focal tweet; only a rest_id
// match is the post the URL asked for.
function find_tweet(entries: RelayNode[], id: string): RelayNode | undefined {
  return list_tweets(entries).find((tweet) => tweet["rest_id"] === id);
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
  // A quote embeds the quoted tweet's result; X never nests a quote's quote.
  const quoted = unwrap_tweet(
    (tweet["quoted_status_result"] as RelayNode | undefined)?.["result"] as
      | RelayNode
      | undefined,
  );
  const id = tweet["rest_id"] as string;
  const handle = (authorLegacy?.["screen_name"] as string) ?? "";

  return {
    id,
    url: `${ORIGIN}/${handle}/status/${id}`,
    text: (legacy["full_text"] as string) ?? "",
    handle,
    author: (authorLegacy?.["name"] as string) ?? "",
    timestamp: legacy["created_at"]
      ? Date.parse(legacy["created_at"] as string) / 1000
      : undefined,
    likes: legacy["favorite_count"] as number | undefined,
    replies: legacy["reply_count"] as number | undefined,
    reposts: legacy["retweet_count"] as number | undefined,
    views: typeof views === "string" ? Number(views) : undefined,
    media: read_media(tweet),
    quoted: quoted && quoted["legacy"] ? read_tweet(quoted) : undefined,
  };
}

// The headers a call to api.x.com takes: the session's cookies when one is
// signed in, a guest token otherwise.
async function auth_headers(
  options: ResolveOptions,
): Promise<Record<string, string>> {
  const cookies = options.cookies;
  if (cookies?.["auth_token"]) return session_headers(cookies, options);
  return {
    ...base_headers(options),
    "x-guest-token": await get_guest_token(options),
  };
}

// The one request every tweet lookup shares: TweetDetail's conversation
// entries and whether they were fetched under a session.
async function fetch_conversation(
  id: string,
  options: ResolveOptions,
): Promise<{ entries: RelayNode[]; signed_in: boolean }> {
  const signed_in = Boolean(options.cookies?.["auth_token"]);
  const body = await graphql(
    "TweetDetail",
    { focalTweetId: id, ...DETAIL_VARIABLES },
    DETAIL_FEATURES,
    await auth_headers(options),
    options,
  );
  return { entries: list_entries(body), signed_in };
}

function missing_tweet(signed_in: boolean): never {
  if (!signed_in) {
    throw new BlockedError("X serves tweets to signed-in sessions only");
  }
  throw new ParseError(
    "Post not found or not visible to the session",
    "twitter",
  );
}

// A guest's TweetDetail answers a node stub — entries carry only the Relay id,
// no legacy body — which is the signal to escalate to the saved session.
export async function fetch_tweet(
  id: string,
  options: ResolveOptions,
): Promise<Tweet> {
  const { entries, signed_in } = await fetch_conversation(id, options);
  const tweet = find_tweet(entries, id);
  if (!tweet) missing_tweet(signed_in);
  return read_tweet(tweet);
}

// The variables a profile timeline page takes; the call reuses the tweet
// lookup's feature flag set.
const USER_VARIABLES = {
  count: 20,
  includePromotedContent: false,
  withQuickPromoteEligibilityTweetFields: true,
  withVoice: true,
  withV2Timeline: true,
};

async function user_id(
  handle: string,
  headers: Record<string, string>,
  options: ResolveOptions,
): Promise<string> {
  const body = (await graphql(
    "UserByScreenName",
    { screen_name: handle, withSafetyModeUserFields: true },
    { responsive_web_graphql_exclude_directive_enabled: true },
    headers,
    options,
  )) as { data?: { user?: { result?: RelayNode } } };
  const id = body.data?.user?.result?.["rest_id"];
  if (typeof id !== "string") {
    throw new ParseError(`X has no account named ${handle}`, "twitter");
  }
  return id;
}

// One page of an account's posts: UserTweets' entries, deduplicated because a
// pinned post also appears in chronology, and the bottom cursor keyed by the
// account's rest_id like the Instagram listing keys its cursor.
export async function list_user_posts(
  handle: string,
  options: ResolveOptions & { cursor?: string },
): Promise<{ tweets: Tweet[]; cursor: string | undefined }> {
  const headers = await auth_headers(options);
  const [saved_id, token] = (options.cursor ?? "").split(":", 2);
  const id =
    token && saved_id ? saved_id : await user_id(handle, headers, options);

  const body = (await graphql(
    "UserTweets",
    {
      userId: id,
      ...(token ? { cursor: token } : {}),
      ...USER_VARIABLES,
    },
    DETAIL_FEATURES,
    headers,
    options,
  )) as { data?: RelayNode };
  if (!body.data) missing_tweet(Boolean(options.cookies?.["auth_token"]));

  const entries = list_entries(body);
  const seen = new Set<string>();
  const tweets = list_tweets(entries).filter((tweet) => {
    const rest_id = tweet["rest_id"] as string;
    if (seen.has(rest_id)) return false;
    seen.add(rest_id);
    return true;
  });

  const bottom = entries.find(
    (entry) =>
      typeof (entry as { entryId?: string }).entryId === "string" &&
      (entry as { entryId: string }).entryId.startsWith("cursor-bottom"),
  );
  const next = (bottom as RelayNode | undefined)?.["content"] as
    | RelayNode
    | undefined;
  const value = next?.["value"];
  return {
    tweets: tweets.map(read_tweet),
    cursor: typeof value === "string" ? `${id}:${value}` : undefined,
  };
}

// The posts an author chained under one tweet: the conversation entries whose
// self_thread points at the thread's first post, focal first.
export async function list_thread(
  id: string,
  options: ResolveOptions,
): Promise<Tweet[]> {
  const { entries, signed_in } = await fetch_conversation(id, options);
  const tweets = list_tweets(entries);
  const focal = tweets.find((tweet) => tweet["rest_id"] === id);
  if (!focal) missing_tweet(signed_in);
  const root =
    ((focal["self_thread"] as RelayNode | undefined)?.["id_str"] as
      | string
      | undefined) ?? id;
  return tweets
    .filter(
      (tweet) =>
        tweet["rest_id"] === root ||
        (tweet["self_thread"] as RelayNode | undefined)?.["id_str"] === root,
    )
    .map(read_tweet);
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
