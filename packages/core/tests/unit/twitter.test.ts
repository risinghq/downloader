import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { BlockedError, NetworkError, ParseError } from "../../src/errors.ts";
import { twitterSessionWorks } from "../../src/index.ts";
import { resolve } from "../../src/resolve.ts";
import { type Call, type Stub, install_stub } from "../support/stub.ts";

// X answers TweetDetail with a bare node id for guests and the tweet for a
// signed-in session, so the cassette suite has no twitter fixture: these
// responses are shaped like the Relay answers observed live, and the fetch
// stub stands in for api.x.com and x.com.

function tweet_result(
  over: Record<string, unknown> = {},
  id = "1129038424130899969",
): unknown {
  return {
    __typename: "Tweet",
    rest_id: id,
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

function detail_body(result: unknown): unknown {
  return {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: "TimelineAddEntries",
            entries: [
              {
                entryId: "tweet-1",
                content: {
                  __typename: "TimelineTimelineItem",
                  itemContent: {
                    __typename: "TimelineTweet",
                    tweet_results: { result },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };
}

const COOKIES = { auth_token: "a", ct0: "c" };

let stub: Stub;
beforeAll(() => {
  stub = install_stub();
});
afterAll(() => stub.restore());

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

function video_detail(call: Call): Response {
  if (call.url.includes("TweetDetail")) {
    return json(
      detail_body(
        tweet_result({ extended_entities: { media: [VIDEO_MEDIA] } }),
      ),
    );
  }
  return json({}, 404);
}

describe("resolve", () => {
  test("reads the video's top bitrate and the tweet's stats", async () => {
    stub.route = video_detail;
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
    stub.route = (call) => {
      if (call.url.includes("TweetDetail")) {
        return json(
          detail_body(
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

  test("a guest's node stub is a block, so the saved session can take over", async () => {
    stub.route = (call) => {
      if (call.url.includes("guest/activate")) {
        return json({ guest_token: "g" });
      }
      if (call.url.includes("TweetDetail")) {
        const node = {
          __typename: "TweetResults",
          rest_id: "1129038424130899969",
        };
        return json(
          detail_body({
            __typename: "TweetResults",
            result: node,
            tweet_results: undefined,
          }),
        );
      }
      return json({}, 404);
    };
    await expect(resolve(STATUS_URL, {})).rejects.toBeInstanceOf(BlockedError);
  });

  test("a refused session is a block, not a parse failure", async () => {
    stub.route = () => json({ errors: [{ message: "Forbidden" }] }, 403);
    await expect(
      resolve(STATUS_URL, { cookies: COOKIES }),
    ).rejects.toBeInstanceOf(BlockedError);
  });

  test("a rotated query id is re-resolved from the site's chunks", async () => {
    stub.route = (call) => {
      if (call.url.includes("/x/status/1")) {
        return new Response(
          '<script src="https://abs.twimg.com/x-web/x-web/assets/abc123.js"></script>',
        );
      }
      if (call.url.includes("abs.twimg.com")) {
        return new Response(
          "x={params:{id:`freshQueryId`,metadata:{},name:`TweetDetail`,operationKind:`query`}}",
        );
      }
      if (call.url.includes("TweetDetail")) {
        if (call.url.includes("freshQueryId")) {
          return json(
            detail_body(
              tweet_result({
                extended_entities: { media: [VIDEO_MEDIA] },
              }),
            ),
          );
        }
        return json({ errors: [{ message: "not found" }] }, 404);
      }
      return json({}, 404);
    };
    const media = await resolve(STATUS_URL, { cookies: COOKIES });
    expect(media.meta.platform).toBe("twitter");
    expect(
      stub.calls.filter((c) => c.url.includes("freshQueryId")).length,
    ).toBe(1);
  });

  test("a post without media is a parse error", async () => {
    stub.route = (call) =>
      call.url.includes("TweetDetail")
        ? json(detail_body(tweet_result({})))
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
});

describe("the login probe", () => {
  test("a resolvable tweet means the session works", async () => {
    // The probe resolves tweet 20, the first tweet ever posted.
    stub.route = (call) =>
      call.url.includes("TweetDetail")
        ? json(
            detail_body(
              tweet_result(
                { extended_entities: { media: [VIDEO_MEDIA] } },
                "20",
              ),
            ),
          )
        : json({}, 404);
    await expect(twitterSessionWorks(COOKIES)).resolves.toBe(true);
  });

  test("a refused probe answers false instead of throwing", async () => {
    stub.route = () => json({ errors: [{ message: "Forbidden" }] }, 403);
    await expect(twitterSessionWorks(COOKIES)).resolves.toBe(false);
  });

  test("a network failure is not a session verdict", async () => {
    stub.route = () => new Response("down", { status: 503 });
    await expect(twitterSessionWorks(COOKIES)).rejects.toBeInstanceOf(
      NetworkError,
    );
  });
});
