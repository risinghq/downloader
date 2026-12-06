# Manual

## Use the command

- [Install](./install.md) installs the command on Linux, macOS and Windows and
  keeps it updated.
- [Download posts](./download.md) saves a post, several posts, an account's
  posts and your saved posts.
- [Log in to Instagram](./login.md) saves the session that saved posts and
  comments need.
- [Read a post's comments](./comments.md) prints a post's comments and replies.
- [Script the command](./output.md) covers `--json`, exit codes and the config
  directory.

## Build on it

- [Serve](./serve.md) is the JSON-lines protocol a desktop app drives the
  downloads through.
- [Using the library](./library.md) explains `resolve`, the result, options and
  supported URL forms.
- [Instagram](./instagram.md) explains post resolution, account and saved
  listing, comments and anonymous access.
- [Facebook](./facebook.md) explains post resolution and page listing.
- [Errors](./errors.md) explains the exported error classes and their fields.

## Contribute

- [Writing an extractor](./extractors.md) explains how to add a platform.
- [How each site serves media](./sites.md) lists the site behavior the
  extractors depend on.
- [Tests and cassettes](./testing.md) explains replay, recording and
  snapshots.
- [Live eval](./eval.md) explains fixture output and live checks.
- [Architecture](./architecture.md) maps the library's source modules and
  request path.
