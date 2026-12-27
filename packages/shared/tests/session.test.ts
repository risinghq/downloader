import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlockedError } from "@totallynotdavid/downloader";
import { type Platform, write_auth } from "../src/config.ts";
import { save_session } from "../src/login.ts";
import {
  type Cookies,
  jar_for,
  NoSessionError,
  required_cookies,
  SessionRefusedError,
  session_platform,
  session_refused,
  with_session,
} from "../src/session.ts";

const dir = await mkdtemp(join(tmpdir(), "downloader-session-"));
process.env["DOWNLOADER_CONFIG_DIR"] = dir;

afterAll(() => rm(dir, { recursive: true, force: true }));

test("session_platform names the site a URL's session belongs to", () => {
  const cases: [string, Platform | undefined][] = [
    ["https://x.com/u/status/1", "twitter"],
    ["https://www.x.com/u/status/1", "twitter"],
    ["https://twitter.com/u/status/1", "twitter"],
    ["https://mobile.twitter.com/u/status/1", "twitter"],
    ["https://m.twitter.com/u/status/1", "twitter"],
    ["https://instagram.com/p/abc/", "instagram"],
    ["https://www.instagram.com/reel/abc/", "instagram"],
    ["https://m.instagram.com/p/abc/", "instagram"],
    ["https://youtube.com/watch?v=1", undefined],
    ["https://notx.com/u/status/1", undefined],
    ["https://x.com.evil.example/", undefined],
  ];
  for (const [url, platform] of cases) {
    expect(session_platform(url), url).toBe(platform);
  }
});

test("jar_for hands a URL only its own platform's jar", () => {
  const instagram = { sessionid: "s" };
  const twitter = { auth_token: "a", ct0: "c" };
  expect(jar_for("instagram", instagram)).toBe(instagram);
  expect(jar_for("instagram", twitter)).toBeUndefined();
  expect(jar_for("instagram")).toBeUndefined();
  expect(jar_for("twitter", twitter)).toBe(twitter);
  expect(jar_for("twitter", instagram)).toBeUndefined();
});

test("required_cookies names the missing platform's session", async () => {
  await write_auth({});
  await expect(required_cookies("twitter")).rejects.toBeInstanceOf(
    NoSessionError,
  );
  await expect(required_cookies("twitter")).rejects.toThrow(
    "No X session is saved",
  );
  await save_session("twitter", { auth_token: "a", ct0: "c" }, "");
  expect(await required_cookies("twitter")).toEqual({
    auth_token: "a",
    ct0: "c",
  });
});

test("session_refused renames only a block", () => {
  expect(() => session_refused("twitter", new Error("boom"))).toThrow("boom");
  expect(() =>
    session_refused("twitter", new BlockedError("refused", 401)),
  ).toThrow(SessionRefusedError);
  expect(() =>
    session_refused("instagram", new BlockedError("refused", 401)),
  ).toThrow("Instagram refused the saved session too");
});

describe("with_session", () => {
  test("a run that passes never reads the saved session", async () => {
    await save_session("twitter", { auth_token: "a", ct0: "c" }, "");
    const seen: (Cookies | undefined)[] = [];
    const out = await with_session(
      async (jar) => {
        seen.push(jar);
        return "ok";
      },
      undefined,
      "twitter",
    );
    expect(out).toEqual({ value: "ok", cookies: undefined });
    expect(seen).toEqual([undefined]);
  });

  test("an anonymous block escalates to the platform's saved session", async () => {
    await save_session("twitter", { auth_token: "a", ct0: "c" }, "");
    await save_session("instagram", { sessionid: "s" }, "someone");
    const seen: (Cookies | undefined)[] = [];
    const out = await with_session(
      async (jar) => {
        seen.push(jar);
        if (!jar) throw new BlockedError("refused", 401);
        return "ok";
      },
      undefined,
      "twitter",
    );
    // The second run got the X jar, not the Instagram one.
    expect(seen).toEqual([undefined, { auth_token: "a", ct0: "c" }]);
    expect(out).toEqual({
      value: "ok",
      cookies: { auth_token: "a", ct0: "c" },
    });
  });

  test("a block with no saved session keeps the first error", async () => {
    await write_auth({});
    const refused = new BlockedError("refused", 401);
    await expect(
      with_session(async () => {
        throw refused;
      }),
    ).rejects.toBe(refused);
  });

  test("a block on the saved session too is a session_refused", async () => {
    await save_session("instagram", { sessionid: "stale" }, "someone");
    await expect(
      with_session(async () => {
        throw new BlockedError("refused", 401);
      }),
    ).rejects.toBeInstanceOf(SessionRefusedError);
  });

  test("a failure that is not a block never retries", async () => {
    await save_session("instagram", { sessionid: "s" }, "someone");
    let runs = 0;
    await expect(
      with_session(async () => {
        runs++;
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(runs).toBe(1);
  });

  test("a jar the caller passed is used once and its block is not renamed", async () => {
    await save_session("instagram", { sessionid: "saved" }, "someone");
    const seen: (Cookies | undefined)[] = [];
    const jar = { sessionid: "given" };
    await expect(
      with_session(async (cookies) => {
        seen.push(cookies);
        throw new BlockedError("refused", 401);
      }, jar),
    ).rejects.toBeInstanceOf(BlockedError);
    expect(seen).toEqual([jar]);
  });
});
