import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "@totallynotdavid/downloader";
import type { Cookies } from "@totallynotdavid/downloader-shared";

// resolve is the one network call; `answered` decides what a call returns and
// `seen` records the jar each call carried.
const seen: { url: string; cookies: Cookies | undefined }[] = [];
let answered: () => Promise<core.MediaResult>;

mock.module("@totallynotdavid/downloader", () => ({
  ...core,
  resolve: async (url: string, options: core.ResolveOptions) => {
    seen.push({ url, cookies: options.cookies });
    return answered();
  },
}));

const { resolve_url } = await import("../src/fetch-media.ts");

const root = await mkdtemp(join(tmpdir(), "downloader-fetch-"));
const config = join(root, "config");

process.env["DOWNLOADER_CONFIG_DIR"] = config;

const media = (): core.MediaResult => ({
  urls: [{ type: "image", url: "https://cdn.test/1.jpg", filename: "1.jpg" }],
  headers: {},
  meta: { title: "", author: "acct", platform: "twitter" },
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  seen.length = 0;
  answered = async () => media();
  await rm(config, { recursive: true, force: true });
  await mkdir(config, { recursive: true });
});

const X_URL = "https://x.com/acct/status/1";
const IG_URL = "https://www.instagram.com/p/abc/";

describe("resolve_url routes the jar by the URL's platform", () => {
  test("an instagram jar is not sent to an X URL", async () => {
    const instagram = { sessionid: "s" };
    await resolve_url(X_URL, instagram);
    expect(seen[0]?.cookies).toBeUndefined();
  });

  test("an X jar reaches an X URL", async () => {
    const twitter = { auth_token: "a", ct0: "c" };
    await resolve_url(X_URL, twitter);
    expect(seen[0]?.cookies).toBe(twitter);
  });

  test("an X jar is not sent to an instagram URL", async () => {
    const twitter = { auth_token: "a", ct0: "c" };
    await resolve_url(IG_URL, twitter);
    expect(seen[0]?.cookies).toBeUndefined();
  });

  test("a URL with no session platform keeps whatever jar it was given", async () => {
    const instagram = { sessionid: "s" };
    await resolve_url("https://youtu.be/abc", instagram);
    expect(seen[0]?.cookies).toBe(instagram);
  });
});

describe("resolve_url escalates a block to the saved session", () => {
  test("an X block retries with the saved X session", async () => {
    const twitter = { auth_token: "a", ct0: "c" };
    await writeFile(
      join(config, "auth.json"),
      JSON.stringify({ twitter: { cookies: twitter } }),
    );
    answered = async () => {
      if (!seen.at(-1)?.cookies) throw new core.BlockedError("refused", 401);
      return media();
    };
    const { cookies } = await resolve_url(X_URL);
    expect(seen.map((s) => s.cookies)).toEqual([undefined, twitter]);
    expect(cookies).toEqual(twitter);
  });

  test("an X block cannot escalate to a saved instagram session", async () => {
    await writeFile(
      join(config, "auth.json"),
      JSON.stringify({ instagram: { cookies: { sessionid: "s" } } }),
    );
    answered = async () => {
      throw new core.BlockedError("refused", 401);
    };
    await expect(resolve_url(X_URL)).rejects.toBeInstanceOf(core.BlockedError);
    expect(seen).toHaveLength(1);
  });

  test("a block on the saved session names the session", async () => {
    const twitter = { auth_token: "a", ct0: "c" };
    await writeFile(
      join(config, "auth.json"),
      JSON.stringify({ twitter: { cookies: twitter } }),
    );
    answered = async () => {
      throw new core.BlockedError("refused", 401);
    };
    await expect(resolve_url(X_URL)).rejects.toThrow(
      "X refused the saved session too",
    );
  });
});
