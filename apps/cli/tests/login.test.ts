import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import * as core from "@totallynotdavid/downloader";

// The session check is the one network call; it accepts a session whose
// sessionid starts with "good" or whose ct0 is "good".
mock.module("@totallynotdavid/downloader", () => ({
  ...core,
  getInstagramViewer: async ({
    cookies,
  }: {
    cookies: Record<string, string>;
  }) => {
    if (!cookies["sessionid"]?.startsWith("good")) {
      throw new core.BlockedError("refused", 401);
    }
    return { username: "viewer" };
  },
  twitterSessionWorks: async (cookies: Record<string, string>) =>
    cookies["ct0"] === "good",
}));

const { main } = await import("../src/main.ts");

const root = await mkdtemp(join(tmpdir(), "downloader-login-"));
const config = join(root, "config");

process.env["DOWNLOADER_CONFIG_DIR"] = config;
process.env["DOWNLOADER_NO_UPDATE_CHECK"] = "1";

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await rm(config, { recursive: true, force: true });
  await mkdir(config, { recursive: true });
});

// Runs the CLI in-process and returns its exit code and the JSON envelope.
async function run(...args: string[]) {
  const lines: string[] = [];
  const write = process.stdout.write;
  process.stdout.write = ((chunk: string) => {
    lines.push(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    const code = await main([...args, "--json"]);
    return { code, envelope: JSON.parse(lines.join("")) };
  } finally {
    process.stdout.write = write;
  }
}

// Replaces stdin for one run, the way a shell pipe would.
async function run_piped(input: string, ...args: string[]) {
  const stdin = Object.getOwnPropertyDescriptor(process, "stdin");
  Object.defineProperty(process, "stdin", {
    value: Readable.from([Buffer.from(input)]),
    configurable: true,
  });
  try {
    return await run(...args);
  } finally {
    if (stdin) Object.defineProperty(process, "stdin", stdin);
  }
}

async function auth_file() {
  return JSON.parse(await readFile(join(config, "auth.json"), "utf8"));
}

describe("downloader login twitter", () => {
  test("a pasted pair saves the X session", async () => {
    const { code, envelope } = await run_piped(
      "auth_token=tok; ct0=good",
      "login",
      "twitter",
    );
    expect(code).toBe(0);
    expect(envelope).toEqual({
      ok: true,
      data: { platform: "twitter", username: "" },
      meta: {},
    });
    const auth = await auth_file();
    expect(auth.twitter.cookies).toEqual({ auth_token: "tok", ct0: "good" });
    expect(auth.instagram).toBeUndefined();
  });

  test("--cookies keeps the X cookies of an export", async () => {
    const file = join(root, "x-cookies.txt");
    await writeFile(
      file,
      [
        "# Netscape HTTP Cookie File",
        "#HttpOnly_.x.com\tTRUE\t/\tTRUE\t0\tauth_token\ttok",
        ".x.com\tTRUE\t/\tTRUE\t0\tct0\tgood",
        ".example.com\tTRUE\t/\tFALSE\t0\tother\to",
        "",
      ].join("\n"),
    );
    const { code } = await run("login", "twitter", "--cookies", file);
    expect(code).toBe(0);
    const auth = await auth_file();
    expect(auth.twitter.cookies).toEqual({ auth_token: "tok", ct0: "good" });
  });

  test("an export without auth_token is no session", async () => {
    const file = join(root, "instagram-cookies.txt");
    await writeFile(file, ".instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\ts\n");
    const { code, envelope } = await run("login", "twitter", "--cookies", file);
    expect(code).toBe(1);
    expect(envelope.error.code).toBe("no_session");
  });

  test("a refused X session is not saved", async () => {
    const { code, envelope } = await run_piped(
      "auth_token=tok; ct0=bad",
      "login",
      "twitter",
    );
    expect(code).toBe(1);
    expect(envelope.error.code).toBe("session_invalid");
    expect(existsSync(join(config, "auth.json"))).toBe(false);
  });

  test("a paste without auth_token is a usage error", async () => {
    const { code, envelope } = await run_piped("ct0=only", "login", "twitter");
    expect(code).toBe(2);
    expect(envelope.error.code).toBe("usage");
  });
});

describe("downloader login", () => {
  test("login without a platform still means instagram", async () => {
    const { code, envelope } = await run_piped("good-sessionid", "login");
    expect(code).toBe(0);
    expect(envelope.data).toEqual({
      platform: "instagram",
      username: "viewer",
    });
    const auth = await auth_file();
    expect(auth.instagram.cookies).toEqual({ sessionid: "good-sessionid" });
    expect(auth.twitter).toBeUndefined();
  });

  test("a paste that names auth_token logs in to X", async () => {
    const { code, envelope } = await run_piped(
      "auth_token=tok; ct0=good",
      "login",
    );
    expect(code).toBe(0);
    expect(envelope.data).toEqual({ platform: "twitter", username: "" });
  });

  test("an export of both sites logs in to instagram", async () => {
    const file = join(root, "both-cookies.txt");
    await writeFile(
      file,
      [
        ".x.com\tTRUE\t/\tTRUE\t0\tauth_token\ttok",
        ".x.com\tTRUE\t/\tTRUE\t0\tct0\tgood",
        ".instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tgood-export",
        "",
      ].join("\n"),
    );
    const { code } = await run("login", "--cookies", file);
    expect(code).toBe(0);
    const auth = await auth_file();
    expect(auth.instagram.cookies).toEqual({ sessionid: "good-export" });
    expect(auth.twitter).toBeUndefined();
  });
});

describe("downloader logout", () => {
  const sessions = {
    instagram: { cookies: { sessionid: "s" }, saved_at: "2026-12-27" },
    twitter: { cookies: { auth_token: "a", ct0: "c" }, saved_at: "2026-12-27" },
  };

  test("logout twitter keeps the instagram session", async () => {
    await writeFile(join(config, "auth.json"), JSON.stringify(sessions));
    const { code, envelope } = await run("logout", "twitter");
    expect(code).toBe(0);
    expect(envelope.data).toEqual({ removed: ["twitter"] });
    const auth = await auth_file();
    expect(auth.instagram.cookies).toEqual({ sessionid: "s" });
    expect(auth.twitter).toBeUndefined();
  });

  test("logout without a platform removes every session", async () => {
    await writeFile(join(config, "auth.json"), JSON.stringify(sessions));
    const { code, envelope } = await run("logout");
    expect(code).toBe(0);
    expect(envelope.data).toEqual({ removed: ["instagram", "twitter"] });
    expect(existsSync(join(config, "auth.json"))).toBe(false);
  });

  test("logout of a platform that was never saved still exits 0", async () => {
    const { code, envelope } = await run("logout", "twitter");
    expect(code).toBe(0);
    expect(envelope.data).toEqual({ removed: [] });
  });
});
