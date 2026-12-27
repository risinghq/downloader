import path from "node:path";
import { NetworkError, ParseError } from "../errors.ts";
import type { MediaItem, MediaResult, ResolveOptions } from "../types.ts";
import { fetch_tweet, type Tweet } from "./twitter-api.ts";

function post_id(url: string): string {
  const id = new URL(url).pathname.match(/\/status(?:es)?\/(\d+)/)?.[1];
  if (!id) throw new ParseError("No post ID in the URL", "twitter");
  return id;
}

function to_item(
  media: Tweet["media"][number],
  id: string,
  index: number,
): MediaItem {
  const type = media.type === "photo" ? "image" : "video";
  const ext =
    path.extname(new URL(media.url).pathname) ||
    (type === "image" ? ".jpg" : ".mp4");
  return {
    type,
    url: media.url,
    filename: `twitter-${id}-${index + 1}${ext}`,
  };
}

function to_meta(tweet: Tweet): MediaResult["meta"] {
  const meta: MediaResult["meta"] = {
    title: tweet.text || "X post",
    author: `${tweet.author} (@${tweet.handle})`,
    platform: "twitter",
  };
  const thumbnail = tweet.media[0]?.thumbnail;
  if (thumbnail !== undefined) meta.thumbnail = thumbnail;
  if (tweet.likes !== undefined) meta.likes = tweet.likes;
  if (tweet.views !== undefined) meta.views = tweet.views;
  if (tweet.replies !== undefined) meta.comments = tweet.replies;
  if (tweet.reposts !== undefined) meta.reposts = tweet.reposts;
  if (tweet.timestamp !== undefined) meta.timestamp = tweet.timestamp;
  return meta;
}

export default async function resolve(
  url: string,
  options: ResolveOptions,
): Promise<MediaResult> {
  try {
    const tweet = await fetch_tweet(post_id(url), options);
    if (tweet.media.length === 0) {
      throw new ParseError("No media found in the post", "twitter");
    }
    return {
      urls: tweet.media.map((m, i) => to_item(m, tweet.id, i)),
      headers: {},
      meta: to_meta(tweet),
    };
  } catch (e: unknown) {
    if (e instanceof NetworkError || e instanceof ParseError) throw e;
    const message = e instanceof Error ? e.message : "Unknown error";
    throw new ParseError(message, "twitter");
  }
}
