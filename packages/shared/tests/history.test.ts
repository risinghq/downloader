import { afterAll, expect, test } from "bun:test";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  history_key,
  read_history,
  remember,
  saved_posts,
} from "../src/history.ts";

const dir = await mkdtemp(join(tmpdir(), "downloader-history-"));
process.env["DOWNLOADER_CONFIG_DIR"] = join(dir, "config");

afterAll(() => rm(dir, { recursive: true, force: true }));

test("one post's URL spellings share a key", () => {
  const key = history_key("https://www.instagram.com/p/ABC/");
  expect(history_key("https://instagram.com/p/ABC?igsh=x")).toBe(key);
  expect(history_key("https://m.instagram.com/p/ABC/#c")).toBe(key);
  expect(history_key("https://www.instagram.com/p/ABD/")).not.toBe(key);
});

test("a post named by its query keeps it, minus tracking parameters", () => {
  const key = history_key("https://www.facebook.com/watch/?v=111");
  expect(history_key("https://m.facebook.com/watch?v=111&__cft__[0]=x#t")).toBe(
    key,
  );
  expect(history_key("https://facebook.com/watch?v=222")).not.toBe(key);
  const photo = history_key("https://www.facebook.com/photo/?fbid=1");
  expect(history_key("https://www.facebook.com/photo/?fbid=2")).not.toBe(photo);
  expect(history_key("https://www.youtube.com/watch?v=a")).not.toBe(
    history_key("https://www.youtube.com/watch?v=b"),
  );
  expect(history_key("https://x.test/p?a=1&b=2")).not.toBe(
    history_key("https://x.test/p?a=1%26b=2"),
  );
});

test("a post is saved while its files exist, judged by its newest entry", async () => {
  const kept = join(dir, "kept.jpg");
  const gone = join(dir, "gone.jpg");
  await writeFile(kept, "x");
  await remember("https://www.instagram.com/p/KEPT/", [kept]);
  await remember("https://www.instagram.com/p/GONE/", [kept]);
  await remember("https://www.instagram.com/p/GONE/", [gone]);
  await appendFile(join(dir, "config", "history.jsonl"), '{"url":"cut');

  const history = await read_history();
  expect(history.map((e) => e.url)).toEqual([
    "https://www.instagram.com/p/GONE/",
    "https://www.instagram.com/p/GONE/",
    "https://www.instagram.com/p/KEPT/",
  ]);

  const saved = await saved_posts();
  expect([...saved.keys()]).toEqual(["instagram.com/p/KEPT"]);
});
