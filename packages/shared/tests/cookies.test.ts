import { describe, expect, test } from "bun:test";
import {
  on_twitter,
  parse_cookies,
  pasted_cookies,
  pasted_twitter,
} from "../src/cookies.ts";

describe("the domain matchers", () => {
  test("on_twitter covers x.com and twitter.com with their subdomains", () => {
    const cases: [string, boolean][] = [
      ["x.com", true],
      [".x.com", true],
      ["api.x.com", true],
      ["twitter.com", true],
      ["mobile.twitter.com", true],
      ["X.COM", true],
      ["notx.com", false],
      ["x.com.evil.example", false],
      ["instagram.com", false],
    ];
    for (const [domain, on] of cases) {
      expect(on_twitter(domain), domain).toBe(on);
    }
  });
});

describe("parse_cookies", () => {
  const netscape = [
    "# Netscape HTTP Cookie File",
    "#HttpOnly_.x.com\tTRUE\t/\tTRUE\t0\tauth_token\ta",
    ".x.com\tTRUE\t/\tTRUE\t0\tct0\tc",
    ".mobile.twitter.com\tTRUE\t/\tFALSE\t0\tguest_id\tg",
    ".instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\ts",
    ".example.com\tTRUE\t/\tFALSE\t0\tother\to",
  ].join("\n");

  test("a cookies.txt export keeps only the platform's domains", () => {
    expect(parse_cookies(netscape, on_twitter)).toEqual({
      auth_token: "a",
      ct0: "c",
      guest_id: "g",
    });
    expect(parse_cookies(netscape)).toEqual({ sessionid: "s" });
  });

  test("a JSON export keeps only the platform's domains", () => {
    const text = JSON.stringify([
      { name: "auth_token", value: "a", domain: ".x.com" },
      { name: "ct0", value: "c", domain: ".twitter.com" },
      { name: "other", value: "o", domain: ".example.com" },
      { name: "domainless", value: "d" },
    ]);
    expect(parse_cookies(text, on_twitter)).toEqual({
      auth_token: "a",
      ct0: "c",
      domainless: "d",
    });
  });

  test("a plain object export takes every pair", () => {
    expect(parse_cookies('{"auth_token":"a","n":5}', on_twitter)).toEqual({
      auth_token: "a",
    });
  });
});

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
