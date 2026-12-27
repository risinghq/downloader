import type {
  ListPostsOptions,
  Post,
  PostPage,
  ResolveOptions,
} from "../types.ts";
import { list_thread, list_user_posts, type Tweet } from "./twitter-api.ts";
import { post_id, to_result } from "./twitter.ts";

// A listing yields only posts a download can use, like the Instagram and
// Facebook listings: a tweet that carries no media is left out.
function to_post(tweet: Tweet): Post | undefined {
  const result = to_result(tweet);
  const first = result.urls[0];
  if (!first) return undefined;
  const post: Post = {
    shortcode: tweet.id,
    url: tweet.url,
    author: tweet.handle,
    type:
      result.urls.length > 1
        ? "carousel"
        : first.type === "video"
          ? "video"
          : "image",
    thumbnail: tweet.media[0]?.thumbnail ?? "",
    resolved: result,
  };
  if (tweet.text) post.caption = tweet.text;
  if (tweet.timestamp !== undefined) post.timestamp = tweet.timestamp;
  if (tweet.likes !== undefined) post.likes = tweet.likes;
  if (tweet.replies !== undefined) post.comments = tweet.replies;
  if (tweet.views !== undefined) post.views = tweet.views;
  return post;
}

// The posts an author chained under the tweet the URL names: the focal tweet
// plus every post of the same self-thread, in display order.
export async function listTwitterThread(
  url: string,
  options: ResolveOptions = {},
): Promise<Post[]> {
  const tweets = await list_thread(post_id(url), options);
  return tweets.flatMap((tweet) => to_post(tweet) ?? []);
}

// One page of an account's posts, matching listInstagramPosts: cursor-paged,
// each post arrives resolved so a download needs no second request.
export async function listTwitterPosts(
  handle: string,
  options: ListPostsOptions = {},
): Promise<PostPage> {
  const page = await list_user_posts(handle, options);
  const posts = page.tweets.flatMap((tweet) => to_post(tweet) ?? []);
  const result: PostPage = { posts };
  if (page.cursor !== undefined) result.cursor = page.cursor;
  return result;
}
