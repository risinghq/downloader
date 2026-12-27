import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { read_auth } from "../src/config.ts";
import { pasted_cookies, pasted_twitter } from "../src/cookies.ts";
import { forget_session, save_session, saved_username } from "../src/login.ts";

const dir = await mkdtemp(join(tmpdir(), "downloader-login-"));
process.env["DOWNLOADER_CONFIG_DIR"] = dir;

afterAll(() => rm(dir, { recursive: true, force: true }));

test("the paste box takes a sessionid or a cookie export", () => {
  expect(pasted_cookies(" sessionid=abc%3A1; ")).toEqual({
    sessionid: "abc%3A1",
  });
  expect(
    pasted_cookies(
      '[{"name":"sessionid","value":"s","domain":".instagram.com"},{"name":"csrftoken","value":"c","domain":".instagram.com"}]',
    ),
  ).toEqual({ sessionid: "s", csrftoken: "c" });
  expect(pasted_cookies('[{"name":"csrftoken","value":"c"}]')).toEqual({});
  expect(pasted_cookies("not a session id")).toEqual({});
  expect(pasted_cookies("")).toEqual({});
});

test("the X paste box takes a token pair or a cookie export", () => {
  expect(pasted_twitter("auth_token=abc; ct0=def")).toEqual({
    auth_token: "abc",
    ct0: "def",
  });
  expect(pasted_twitter("auth_token=abc")).toEqual({ auth_token: "abc" });
  expect(pasted_twitter("abc123token")).toEqual({ auth_token: "abc123token" });
  expect(
    pasted_twitter(
      '[{"name":"auth_token","value":"a","domain":".x.com"},{"name":"ct0","value":"c","domain":".twitter.com"},{"name":"other","value":"o","domain":".example.com"}]',
    ),
  ).toEqual({ auth_token: "a", ct0: "c" });
  expect(
    pasted_twitter('[{"name":"ct0","value":"c","domain":".x.com"}]'),
  ).toEqual({});
  expect(pasted_twitter("not a token; pair=here")).toEqual({});
  expect(pasted_twitter("")).toEqual({});
});

test("a saved session is what the cli reads, and logout removes it", async () => {
  expect(await saved_username("instagram")).toBeUndefined();
  await save_session("instagram", { sessionid: "s" }, "someone");
  expect(await saved_username("instagram")).toBe("someone");
  expect((await read_auth()).instagram?.cookies).toEqual({ sessionid: "s" });
  if (process.platform !== "win32") {
    expect((await stat(join(dir, "auth.json"))).mode & 0o777).toBe(0o600);
  }
  expect(await forget_session("instagram")).toBe(true);
  expect(await saved_username("instagram")).toBeUndefined();
  expect(await forget_session("instagram")).toBe(false);
});

test("the X session lives beside the Instagram one", async () => {
  await save_session("instagram", { sessionid: "s" }, "someone");
  await save_session("twitter", { auth_token: "a", ct0: "c" }, "");
  const auth = await read_auth();
  expect(auth.instagram?.cookies).toEqual({ sessionid: "s" });
  expect(auth.twitter?.cookies).toEqual({ auth_token: "a", ct0: "c" });
  expect(await forget_session("twitter")).toBe(true);
  expect((await read_auth()).twitter).toBeUndefined();
  expect((await read_auth()).instagram?.cookies).toEqual({ sessionid: "s" });
});
