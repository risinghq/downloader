import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { BlockedError, ParseError } from "../../src/errors.ts";
import {
  listTwitterPosts,
  listTwitterThread,
} from "../../src/extractors/twitter-posts.ts";
import { resolve } from "../../src/resolve.ts";

// X answers TweetDetail with the post's text but no media for a guest and
// the full body for a signed-in session, so the cassette suite has no twitter
// fixture: these responses are shaped like the Relay answers observed live,
// and the fetch stub stands in for api.x.com and x.com.

function tweet_result(
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    __typename: "Tweet",
    rest_id: "1129038424130899969",
    core: {
      user_results: {
        result: {
          __typename: "User",
          legacy: { name: "Dave Mullins", screen_name: "_DaveMullins" },
        },
      },
    },
    legacy: {
      full_text: "Final animation on my Helen phone shots",
      created_at: "Tue May 21 13:38:31 +0000 2019",
      favorite_count: 4512,
      retweet_count: 388,
      reply_count: 24,
      extended_entities: { media: [] },
      ...over,
    },
    views: { count: "904129" },
  };
}

function item(content: unknown): unknown {
  return {
    entryId: "tweet-x",
    content: {
      __typename: "TimelineTimelineItem",
      itemContent: {
        __typename: "TimelineTweet",
        tweet_results: { result: content },
      },
    },
  };
}

function detail_body(...entries: unknown[]): unknown {
  return {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: "TimelineAddEntries",
            entries,
          },
        ],
      },
    },
  };
}

const COOKIES = { auth_token: "a", ct0: "c" };

const calls: string[] = [];

// Routes by URL substring; a function lets a test change the answer mid-run.
let answer: (url: string, init?: RequestInit) => Response;

function install(): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push(url);
    return answer(url, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

const VIDEO_MEDIA = {
  type: "video",
  media_url_https: "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg",
  video_info: {
    variants: [
      {
        content_type: "video/mp4",
        bitrate: 288000,
        url: "https://video.twimg.com/ext_tw_video/1/pu/vid/320x240/lo.mp4",
      },
      {
        content_type: "application/x-mpegURL",
        url: "https://video.twimg.com/ext_tw_video/1/pu/pl/x.m3u8",
      },
      {
        content_type: "video/mp4",
        bitrate: 832000,
        url: "https://video.twimg.com/ext_tw_video/1/pu/vid/640x480/hi.mp4",
      },
    ],
  },
};

const STATUS_URL = "https://x.com/_DaveMullins/status/1129038424130899969";

let uninstall: () => void;
beforeAll(() => {
  uninstall = install();
});
afterAll(() => uninstall());

describe("resolve", () => {
  test("reads the video's top bitrate and the tweet's stats", async () => {
    answer = (url) => {
      if (url.includes("TweetDetail")) {
        return json(
          detail_body(
            item(tweet_result({ extended_entities: { media: [VIDEO_MEDIA] } })),
          ),
        );
      }
      return json({}, 404);
    };
    const media = await resolve(STATUS_URL, { cookies: COOKIES });
    expect(media.urls).toEqual([
      {
        type: "video",
        url: "https://video.twimg.com/ext_tw_video/1/pu/vid/640x480/hi.mp4",
        filename: "twitter-1129038424130899969-1.mp4",
      },
    ]);
    expect(media.meta).toEqual({
      title: "Final animation on my Helen phone shots",
      author: "Dave Mullins (@_DaveMullins)",
      platform: "twitter",
      thumbnail: "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg",
      likes: 4512,
      views: 904129,
      comments: 24,
      reposts: 388,
      timestamp: 1558445911,
    });
  });

  test("reads photos at orig size", async () => {
    answer = (url) => {
      if (url.includes("TweetDetail")) {
        return json(
          detail_body(
            item(
              tweet_result({
                extended_entities: {
                  media: [
                    {
                      type: "photo",
                      media_url_https: "https://pbs.twimg.com/media/one.jpg",
                    },
                    {
                      type: "photo",
                      media_url_https: "https://pbs.twimg.com/media/two.jpg",
                    },
                  ],
                },
              }),
            ),
          ),
        );
      }
      return json({}, 404);
    };
    const media = await resolve(STATUS_URL, { cookies: COOKIES });
    expect(media.urls).toEqual([
      {
        type: "image",
        url: "https://pbs.twimg.com/media/one.jpg?name=orig",
        filename: "twitter-1129038424130899969-1.jpg",
      },
      {
        type: "image",
        url: "https://pbs.twimg.com/media/two.jpg?name=orig",
        filename: "twitter-1129038424130899969-2.jpg",
      },
    ]);
  });

  test("a guest's media-stripped answer is a block, so the saved session can take over", async () => {
    answer = (url) => {
      if (url.includes("guest/activate")) {
        return json({ guest_token: "g" });
      }
      if (url.includes("TweetDetail")) {
        // The guest form of the focal post: text fields, no media list.
        const stub = {
          __typename: "Tweet",
          rest_id: "1129038424130899969",
          details: { full_text: "Final animation on my Helen phone shots" },
        };
        return json(detail_body(item(stub)));
      }
      return json({}, 404);
    };
    await expect(resolve(STATUS_URL, {})).rejects.toBeInstanceOf(BlockedError);
  });

  test("a refused session is a block, not a parse failure", async () => {
    answer = () => json({ errors: [{ message: "Forbidden" }] }, 403);
    await expect(
      resolve(STATUS_URL, { cookies: COOKIES }),
    ).rejects.toBeInstanceOf(BlockedError);
  });

  test("a rotated query id is re-resolved from the site's chunks", async () => {
    answer = (url) => {
      if (url.includes("/x/status/1")) {
        return new Response(
          '<script src="https://abs.twimg.com/x-web/x-web/assets/abc123.js"></script>',
        );
      }
      if (url.includes("abs.twimg.com")) {
        return new Response(
          "x={params:{id:`freshQueryId`,metadata:{},name:`TweetDetail`,operationKind:`query`}}",
        );
      }
      if (url.includes("TweetDetail")) {
        if (url.includes("freshQueryId")) {
          return json(
            detail_body(
              item(
                tweet_result({
                  extended_entities: { media: [VIDEO_MEDIA] },
                }),
              ),
            ),
          );
        }
        return json({ errors: [{ message: "not found" }] }, 404);
      }
      return json({}, 404);
    };
    const media = await resolve(STATUS_URL, { cookies: COOKIES });
    expect(media.meta.platform).toBe("twitter");
    expect(calls.filter((u) => u.includes("freshQueryId")).length).toBe(1);
  });

  test("a post without media is a parse error", async () => {
    answer = (url) =>
      url.includes("TweetDetail")
        ? json(detail_body(item(tweet_result({}))))
        : json({}, 404);
    await expect(
      resolve(STATUS_URL, { cookies: COOKIES }),
    ).rejects.toBeInstanceOf(ParseError);
  });

  test("a URL without a status id is a parse error", async () => {
    await expect(
      resolve("https://x.com/nasa", { cookies: COOKIES }),
    ).rejects.toBeInstanceOf(ParseError);
  });

  test("a quote adds the quoted post's media after the post's own", async () => {
    const quoted = tweet_result({});
    (quoted as Record<string, unknown>)["rest_id"] = "999";
    const focal = tweet_result({
      extended_entities: {
        media: [
          {
            type: "photo",
            media_url_https: "https://pbs.twimg.com/media/f.jpg",
          },
        ],
      },
    });
    (focal as Record<string, unknown>)["quoted_status_result"] = {
      result: {
        ...quoted,
        legacy: {
          ...(quoted as { legacy: object }).legacy,
          extended_entities: {
            media: [
              {
                type: "photo",
                media_url_https: "https://pbs.twimg.com/media/q.jpg",
              },
            ],
          },
        },
      },
    };
    answer = (url) =>
      url.includes("TweetDetail")
        ? json(detail_body(item(focal)))
        : json({}, 404);
    const media = await resolve(STATUS_URL, { cookies: COOKIES });
    expect(media.urls).toEqual([
      {
        type: "image",
        url: "https://pbs.twimg.com/media/f.jpg?name=orig",
        filename: "twitter-1129038424130899969-1.jpg",
      },
      {
        type: "image",
        url: "https://pbs.twimg.com/media/q.jpg?name=orig",
        filename: "twitter-999-1.jpg",
      },
    ]);
  });
});

// A conversation module carries replies one level deeper than timeline items.
function thread_module(...tweets: unknown[]): unknown {
  return {
    entryId: "conversationthread-1",
    content: {
      __typename: "TimelineTimelineModule",
      items: tweets.map((result) => ({
        entryId: "x",
        item: {
          itemContent: {
            __typename: "TimelineTweet",
            tweet_results: { result },
          },
        },
      })),
    },
  };
}

describe("listTwitterThread", () => {
  test("returns the self-thread's media posts in order", async () => {
    const root = tweet_result({
      extended_entities: {
        media: [
          {
            type: "photo",
            media_url_https: "https://pbs.twimg.com/media/root.jpg",
          },
        ],
      },
    });
    const chained = {
      ...tweet_result({
        extended_entities: {
          media: [
            {
              type: "photo",
              media_url_https: "https://pbs.twimg.com/media/next.jpg",
            },
          ],
        },
      }),
      rest_id: "2000",
      self_thread: { id_str: "1129038424130899969" },
    };
    const other = {
      ...tweet_result({}),
      rest_id: "3000",
      self_thread: { id_str: "999" },
    };
    answer = (url) =>
      url.includes("TweetDetail")
        ? json(detail_body(item(root), thread_module(chained, other)))
        : json({}, 404);
    const posts = await listTwitterThread(STATUS_URL, { cookies: COOKIES });
    expect(posts.map((post) => post.shortcode)).toEqual([
      "1129038424130899969",
      "2000",
    ]);
    expect(posts[1]?.resolved?.urls?.[0]?.filename).toBe("twitter-2000-1.jpg");
  });

  test("a focal post that is a reply takes its thread's root", async () => {
    const root = {
      ...tweet_result({}),
      rest_id: "100",
    };
    const focal = {
      ...tweet_result({
        extended_entities: {
          media: [
            {
              type: "photo",
              media_url_https: "https://pbs.twimg.com/media/focal.jpg",
            },
          ],
        },
      }),
      self_thread: { id_str: "100" },
    };
    answer = (url) =>
      url.includes("TweetDetail")
        ? json(detail_body(item(root), item(focal)))
        : json({}, 404);
    const posts = await listTwitterThread(STATUS_URL, { cookies: COOKIES });
    expect(posts.map((post) => post.shortcode)).toEqual([
      "1129038424130899969",
    ]);
  });
});

function user_body(...entries: unknown[]): unknown {
  return {
    data: {
      user_result_by_screen_name: {
        result: {
          profile_user_originals_timeline: {
            timeline: {
              instructions: [{ type: "TimelineAddEntries", entries }],
            },
          },
        },
      },
    },
  };
}

describe("listTwitterPosts", () => {
  const cursor_entry = {
    entry_id: "cursor-bottom-1",
    content: {
      __typename: "TimelineTimelineCursor",
      cursor_type: "Bottom",
      value: "NEXT",
    },
  };

  test("pages the account's own posts and keeps the bottom cursor", async () => {
    const tweet = {
      ...tweet_result({
        extended_entities: {
          media: [
            {
              type: "photo",
              media_url_https: "https://pbs.twimg.com/media/p.jpg",
            },
          ],
        },
      }),
      core: {
        user_results: {
          result: {
            __typename: "User",
            core: { name: "NASA", screen_name: "NASA" },
          },
        },
      },
    };
    // A context tweet by another author, as a conversation module carries.
    const other = {
      ...tweet_result({}),
      rest_id: "777",
      core: {
        user_results: {
          result: {
            __typename: "User",
            legacy: { name: "Someone", screen_name: "someone" },
          },
        },
      },
    };
    answer = (url) => {
      if (url.includes("UserOriginalsTimeline")) {
        expect(url).toContain("screenName%22%3A%22nasa");
        return json(user_body(item(tweet), item(other), cursor_entry));
      }
      return json({}, 404);
    };
    const page = await listTwitterPosts("nasa", { cookies: COOKIES });
    expect(page.posts.map((post) => post.shortcode)).toEqual([
      "1129038424130899969",
    ]);
    expect(page.posts[0]?.resolved?.urls?.[0]?.filename).toBe(
      "twitter-1129038424130899969-1.jpg",
    );
    expect(page.cursor).toBe("NEXT");
  });

  test("a cursor continues the page", async () => {
    calls.length = 0;
    answer = (url) =>
      url.includes("UserOriginalsTimeline") ? json(user_body()) : json({}, 404);
    const page = await listTwitterPosts("nasa", {
      cookies: COOKIES,
      cursor: "NEXT",
    });
    expect(page.cursor).toBeUndefined();
    expect(
      calls.some(
        (u) =>
          u.includes("UserOriginalsTimeline") &&
          u.includes("cursor%22%3A%22NEXT"),
      ),
    ).toBe(true);
  });

  test("posts without media are left out", async () => {
    answer = (url) =>
      url.includes("UserOriginalsTimeline")
        ? json(user_body(item(tweet_result({}))))
        : json({}, 404);
    const page = await listTwitterPosts("nasa", { cookies: COOKIES });
    expect(page.posts).toEqual([]);
  });
});
