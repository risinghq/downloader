# How each site serves media

The facts the extractors depend on. Each one comes from the site's responses, so
a site change breaks the matching extractor first. The [cassettes](./testing.md)
record the responses.

## Reddit

`www.reddit.com` and its `.json` API answer an anonymous request with a login
wall or a script challenge. `embed.reddit.com` still serves the post as HTML, so
[`reddit.ts`](../packages/core/src/extractors/reddit.ts) reads that page.

- The embed page needs a subreddit in its path but serves any post under any
  name. With the wrong name it omits the post body and names the real permalink
  in `canonical-url-updater`. The extractor sends a placeholder and follows that
  permalink.
- A post on a user profile lives in the subreddit `u_<name>`.
- The player lists muxed MP4s in `packaged-media-json` on only some page loads.
  The DASH manifest keeps video and audio in separate files.
- A carousel shows resized previews named `<slug>-v0-<media id>.<ext>`. The
  original sits at `i.redd.it/<media id>.<ext>`.

## YouTube

[`youtube.ts`](../packages/core/src/extractors/youtube.ts) calls the player API
as the `IOS_PRODUCER` and `VISIONOS` clients. Both return direct URLs that need
no signature decipher and no PO token. The `ANDROID` and `IOS` clients now serve
SABR-only formats, or adaptive URLs that stop after about 60 seconds without a
PO token. `VISIONOS` asks for a bot check unless the request carries
`visitorData`.

The player response carries no like or comment counts, so the extractor reads
them from `/next`. The path to the counts shifts across clients, so it searches
by key. `/next` and the watch page only enrich the result and degrade by
omitting fields.

googlevideo.com sends about 30 KB/s for a request with no `Range` header or with
a range over 10 MiB. A range of 10 MiB or less gets full speed, so
[`download.ts`](../packages/shared/src/download.ts) asks for 10 MiB chunks.

## TikTok

TikTok answers a first visit with a proof-of-work page. The extractor finds `n`
such that `sha256(a + n)` equals the page's digest and sends the answer back as
a cookie. The video CDN answers 403 without the session's chain token. A share
link (`vm.tiktok.com`, `/t/`) redirects to the post, or to the home page once it
has expired. The video path serves photo posts too.

## X

[`twitter-api.ts`](../packages/core/src/extractors/twitter-api.ts) calls the
same GraphQL operation the X app and site use: `TweetDetail` on `api.x.com` with
the app's public bearer token. Every logged-out answer has been reduced to a
node stub — guest tokens, syndication, the status page itself — so a signed-in
session's `auth_token` and `ct0` cookies are required; `ct0` goes in the
`x-csrf-token` header. A refused session surfaces as a block.

- An operation's query id rotates with each web release. The extractor keeps the
  last known ids and, on a 4xx or a GraphQL error, re-reads them from the site's
  JS chunks, which carry a `params:{id,name,operationKind}` map and link to
  their lazy sibling chunks; the scan walks that graph.
- The answer is `threaded_conversation_with_injections_v2` instructions; the
  tweet is the `TimelineTweet` entry whose `rest_id` matches the URL's id. A
  quoted tweet comes inside `quoted_status_result` and its media joins the
  answer after the post's own.
- The conversation also carries the author's self-thread: posts whose
  `self_thread` id matches the thread's first post. `listTwitterThread` reads
  them from the same call; `downloader <url> --thread` downloads them.
- `listTwitterPosts` lists an account's media posts: `UserOriginalsTimeline`
  takes the handle as `screenName` and pages the timeline, filtered to the
  account's own tweets because conversation modules also carry context posts;
  the `Bottom` cursor entry continues it.
- Photos come from `pbs.twimg.com/media/` and are fetched at `?name=orig` size.
  A video's `video_info.variants` lists MP4s by bitrate and an HLS playlist; the
  top-bitrate MP4 wins.

## Facebook

[`facebook.ts`](../packages/core/src/extractors/facebook.ts) reads the JSON in
the page's script blocks.

- The progressive MP4 carries video and sound in one file. The DASH streams on
  the same page are split and would need a merge.
- A post page embeds at most five items of a carousel. Its media set page names
  every item at a lower resolution than each item's own page. A photo the post
  page carries at full size is used as is. Any other item is read from its own
  page.
- A post page focuses its story as `node_v2`, beside other recent posts of the
  author whose media would otherwise match first.
- Share links and private posts answer with a login page.

[`facebook-posts.ts`](../packages/core/src/extractors/facebook-posts.ts) sends
`ProfileCometTimelineFeedRefetchQuery`, which answers without cookies, `lsd` or
`fb_dtsg`. Relay rejects the request unless every provider in the request is
set.

- The server returns at most 3 stories per request whatever `count` asks for.
- The reply streams one JSON document per line. The first holds the first story,
  each `$stream$` line one more, and the last line the page info. Deferred lines
  patch fields deeper in a story and are not needed.
- A page served by name runs its timeline under its owner's user ID, which the
  profile page names. A page's own ID is a different number.
- A carousel links to its post, whose page names every item. A single photo or
  video links to its own page, a fraction of the post page's size.

## Instagram

Instagram's behavior for sessions is in [Instagram](./instagram.md). The
extractor notes:

- Candidates are ordered by size, so the first image candidate is the largest.
- The v1 API redirects in a loop without `ds_user_id`. A `sessionid` begins with
  the account ID and an encoded colon, so a pasted `sessionid` alone is enough.
- A logged-in call that lacks the headers a same-origin browser fetch sends
  fails with error 1357054, so every session request carries them.
- A signed-out or flagged session gets a redirect to login. A logged-in page
  embeds the request tokens and the viewer. A page without them means the
  session expired.
- Anonymous requests to the comments API get the login page. Both comment
  listings page by `min_id`.
- The saved feed always belongs to the session's account, whatever username the
  URL names. Feed items carry full media, so every saved post comes resolved.
- The signed-in timeline pages by username, and its nodes carry full media.

## Imgur

The id is the last path segment, or the end of a gallery slug such as
`/gallery/some-title-<id>`. Only a gallery post names its author and votes. An
album or an image names the uploader by account id alone, and a deleted account
leaves the post up with an unknown author.
