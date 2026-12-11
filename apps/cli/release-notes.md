@totallynotdavid/downloader-cli 0.4.0 is out.

This release comes a week after 0.3.0. It adds the Instagram saved feed,
Facebook accounts, a comments command and a download history, and it makes
listing and downloading large accounts faster.

`--list` now takes `--limit <n>` and `--all`, so a script can number posts past
the first page and `--pick` can reach them (the numbers a longer list prints are
the ones `--pick` counts). `--all` and `--limit` also start downloading each
page as it arrives instead of waiting for the whole account.

`downloader https://www.instagram.com/<you>/saved/` lists and downloads your
saved posts, newest save first, and `--by-collection` saves each collection into
its own folder. A named collection's URL lists only that collection. `--type`
and `--author` filter any listing before `--list`, `--pick` or `--limit` apply,
and `--metadata` appends one JSON line per downloaded post to `posts.jsonl`. All
of these need a session: `downloader login` saves one, and
`downloader login --browser firefox` reads it straight out of a signed-in
browser. `downloader comments <post url>` prints an Instagram post's comments,
with `--replies` for the threads under them.

A Facebook page or profile URL now works like `@user`: it lists the page's posts
for the picker and the flags above. `downloader <url> <url>...` downloads
several posts, and `downloader -` reads URLs from stdin. Downloads write
`<name>.part` and resume where they stopped, a stalled server fails after 30
seconds instead of hanging, and a history file
(`~/.config/downloader/history.jsonl`) skips a post whose files are already
there.

On the sites: TikTok share links now resolve, and the post page's proof-of-work
challenge is solved, so TikTok downloads work again. X posts resolve through
fxtwitter, YouTube asks a client that still returns full-length direct formats,
and Reddit reads the embed page when the post page refuses. Errors name the host
and `--debug` prints each request's method, host, status and time.

Two smaller things: a run in a terminal checks GitHub once a day for a newer
release and prints the install command when there is one
(`DOWNLOADER_NO_UPDATE_CHECK=1` turns it off), and `downloader serve` answers a
JSON-lines protocol for the Windows app in this repository. The manual now lives
at https://opensource.rising.sh/downloader/.

## Known problems

`downloader login --browser` cannot read Chromium cookies on Windows, where the
browser encrypts them with a key only it holds; use Firefox or `--cookies`
there. `--by-collection` names its folders by collection ID, not name:
Instagram's feed does not return names. A Facebook listing keeps only posts that
carry their own photo or video, so shares and text posts do not appear.

## What to do

Run the install command again; it updates an installed copy:

```sh
curl -fsSL https://opensource.rising.sh/downloader/install.sh | sh
```

On Windows: `irm https://opensource.rising.sh/downloader/install.ps1 | iex`.

Report problems at https://github.com/risinghq/downloader/issues.
