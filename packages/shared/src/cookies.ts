import type { Cookies } from "./session.ts";

export type CookieDomain = (domain: string) => boolean;

const match = (...domains: string[]): CookieDomain => {
  return (domain: string): boolean => {
    const host = domain.replace(/^\./, "").toLowerCase();
    return domains.some((d) => host === d || host.endsWith(`.${d}`));
  };
};

export const on_instagram = match("instagram.com");
export const on_twitter = match("x.com", "twitter.com");

function from_netscape(text: string, on_domain: CookieDomain): Cookies {
  const cookies: Cookies = {};
  for (const raw of text.split("\n")) {
    // curl marks HttpOnly cookies with this prefix on an otherwise normal line.
    const line = raw.replace(/^#HttpOnly_/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const [domain, , , , , name, value] = line.split("\t");
    if (domain && on_domain(domain) && name && value !== undefined) {
      cookies[name] = value;
    }
  }
  return cookies;
}

type JsonCookie = { name?: unknown; value?: unknown; domain?: unknown };

function from_json(parsed: unknown, on_domain: CookieDomain): Cookies {
  const cookies: Cookies = {};
  if (Array.isArray(parsed)) {
    for (const c of parsed as JsonCookie[]) {
      const on = typeof c.domain !== "string" || on_domain(c.domain);
      if (on && typeof c.name === "string" && typeof c.value === "string") {
        cookies[c.name] = c.value;
      }
    }
  } else if (parsed && typeof parsed === "object") {
    for (const [name, value] of Object.entries(parsed)) {
      if (typeof value === "string") cookies[name] = value;
    }
  }
  return cookies;
}

// Reads a cookies.txt export, a browser extension's JSON array, or a plain
// {"name": "value"} object, keeping only the platform's cookies.
export function parse_cookies(
  text: string,
  on_domain: CookieDomain = on_instagram,
): Cookies {
  const trimmed = text.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      return from_json(JSON.parse(trimmed), on_domain);
    } catch {
      return {};
    }
  }
  return from_netscape(trimmed, on_domain);
}

// Accepts the bare value or a pasted "sessionid=…" pair.
export function parse_sessionid(text: string): string {
  return text
    .trim()
    .replace(/^sessionid=/, "")
    .replace(/;$/, "")
    .trim();
}

// One paste box takes a cookie export or a bare sessionid. Returns no
// cookies when the text holds no session.
export function pasted_cookies(text: string): Cookies {
  const cookies = parse_cookies(text);
  if (cookies["sessionid"]) return cookies;
  const sessionid = parse_sessionid(text);
  return /^[^\s[{]+$/.test(sessionid) ? { sessionid } : {};
}

// A pasted "auth_token=…; ct0=…" pair, a single auth_token= pair, or the bare
// token value.
function pasted_pair(text: string): Cookies {
  const trimmed = text.trim().replace(/;$/, "");
  const cookies: Cookies = {};
  for (const part of trimmed.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    const value = rest.join("=");
    if (name === "auth_token" || name === "ct0") cookies[name] = value;
  }
  if (cookies["auth_token"]) return cookies;
  // A bare token is the whole paste, with no "=" inside it.
  return /^[^\s;=[{]+$/.test(trimmed) ? { auth_token: trimmed } : {};
}

// One paste box takes a cookie export, an "auth_token=…; ct0=…" header pair, or
// the bare auth_token. Returns no cookies when the text holds no session.
export function pasted_twitter(text: string): Cookies {
  const cookies = parse_cookies(text, on_twitter);
  if (cookies["auth_token"]) return cookies;
  return pasted_pair(text);
}
