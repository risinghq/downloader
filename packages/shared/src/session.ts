import { BlockedError } from "@totallynotdavid/downloader";
import { type Platform, read_auth } from "./config.ts";
import { debug } from "./log.ts";

export type Cookies = Record<string, string>;

const PLATFORM_NAME: Record<Platform, string> = {
  instagram: "Instagram",
  twitter: "X",
};

export class SessionRefusedError extends Error {
  constructor(platform: Platform) {
    super(`${PLATFORM_NAME[platform]} refused the saved session too`);
    this.name = "SessionRefusedError";
  }
}

export class NoSessionError extends Error {
  constructor(platform: Platform) {
    super(`No ${PLATFORM_NAME[platform]} session is saved`);
    this.name = "NoSessionError";
  }
}

// The cookie that proves a jar belongs to a platform's session.
const SESSION_COOKIE: Record<Platform, string> = {
  instagram: "sessionid",
  twitter: "auth_token",
};

// The platform a URL's session belongs to, when the site has one at all.
export function session_platform(url: string): Platform | undefined {
  const host = new URL(url).hostname.replace(/^www\.|^(mobile|m)\./, "");
  if (host === "instagram.com") return "instagram";
  if (host === "twitter.com" || host === "x.com") return "twitter";
  return undefined;
}

// The jar holds a session only when it carries the platform's session cookie.
// Reusing an Instagram jar on an X URL would fail anonymously, so batches check
// before they pass a jar on to the next post.
export function jar_for(
  platform: Platform,
  jar?: Cookies,
): Cookies | undefined {
  return jar?.[SESSION_COOKIE[platform]] ? jar : undefined;
}

export async function saved_cookies(
  platform: Platform = "instagram",
): Promise<Cookies | undefined> {
  return (await read_auth())[platform]?.cookies;
}

export async function required_cookies(platform: Platform): Promise<Cookies> {
  const cookies = await saved_cookies(platform);
  if (!cookies) throw new NoSessionError(platform);
  return cookies;
}

// A block on a request that already carried the saved session means the
// session is the problem, so logging in again is the fix and the anonymous
// block hint would mislead.
export function session_refused(platform: Platform, e: unknown): never {
  if (!(e instanceof BlockedError)) throw e;
  throw new SessionRefusedError(platform);
}

// Anonymous first: a request made with the account can get the account
// flagged. The saved session is used only when the site refuses anonymous
// access, and the caller learns which cookies worked so later calls reuse them.
export async function with_session<T>(
  run: (cookies: Cookies | undefined) => Promise<T>,
  cookies?: Cookies,
  platform: Platform = "instagram",
): Promise<{ value: T; cookies: Cookies | undefined }> {
  try {
    return { value: await run(cookies), cookies };
  } catch (e) {
    if (cookies || !(e instanceof BlockedError)) throw e;
    const saved = await saved_cookies(platform);
    if (!saved) throw e;
    debug("anonymous request was refused; retrying with the saved session");
    return {
      value: await run(saved).catch((error) =>
        session_refused(platform, error),
      ),
      cookies: saved,
    };
  }
}
