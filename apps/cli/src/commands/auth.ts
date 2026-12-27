import { readFile } from "node:fs/promises";
import { password } from "@inquirer/prompts";
import {
  BlockedError,
  getInstagramViewer,
  twitterSessionWorks,
} from "@totallynotdavid/downloader";
import { type CommandSpec, parse, UsageError } from "../args.ts";
import { BROWSERS, browser_cookies } from "../browsers.ts";
import {
  type Cookies,
  forget_session,
  on_twitter,
  parse_cookies,
  pasted_cookies,
  pasted_twitter,
  type Platform,
  read_auth,
  save_session,
} from "@totallynotdavid/downloader-shared";
import { CliError } from "../errors.ts";
import {
  color,
  data,
  interactive,
  json_ok,
  log,
  spin,
  success,
} from "../output.ts";

const PLATFORMS: Platform[] = ["instagram", "twitter"];

// How a platform takes, checks and names its session.
type Login = {
  name: string;
  steps: string[];
  prompt: string;
  // The session cookie an export or a browser read must hold.
  cookie: string;
  // Reads the pasted or piped text.
  paste: (text: string) => Cookies;
  // Reads a cookies.txt or JSON export's text.
  export: (text: string) => Cookies;
  // Confirms the session works; resolves to the account name when known.
  check: (cookies: Cookies) => Promise<string>;
};

const FLOWS: Record<Platform, Login> = {
  instagram: {
    name: "Instagram",
    steps: [
      "Open https://www.instagram.com in your browser and sign in.",
      "Open the developer tools (F12) and go to Application › Cookies (Storage › Cookies in Firefox).",
      "Select https://www.instagram.com and copy the value of the sessionid cookie.",
    ],
    prompt: "Paste the sessionid",
    cookie: "sessionid",
    paste: pasted_cookies,
    export: parse_cookies,
    check: async (cookies) => {
      const viewer = await getInstagramViewer({ cookies });
      return viewer.username;
    },
  },
  twitter: {
    name: "X",
    steps: [
      "Open https://x.com in your browser and sign in.",
      "Open the developer tools (F12) and go to Application › Cookies (Storage › Cookies in Firefox).",
      "Select https://x.com and copy the auth_token and ct0 cookies as auth_token=…; ct0=….",
    ],
    prompt: "Paste auth_token=…; ct0=…",
    cookie: "auth_token",
    paste: pasted_twitter,
    export: (text) => parse_cookies(text, on_twitter),
    check: async (cookies) => {
      if (!(await twitterSessionWorks(cookies))) {
        throw new BlockedError("X refused the session");
      }
      return "";
    },
  },
};

export const login_spec: CommandSpec = {
  name: "login",
  usage: "login [instagram|twitter]",
  description:
    "Save a session for a site that refuses anonymous access. Instagram is the default.",
  flags: [
    {
      name: "cookies",
      type: "string",
      arg: "file",
      description: "Read cookies from a cookies.txt or JSON export",
    },
    {
      name: "browser",
      type: "string",
      arg: "name",
      description: `Read cookies from a signed-in browser: ${BROWSERS.join(", ")}`,
    },
  ],
  examples: [
    "downloader login",
    "downloader login twitter",
    "downloader login twitter --browser firefox",
    "downloader login --cookies cookies.txt",
    "pbpaste | downloader login",
  ],
};

export const logout_spec: CommandSpec = {
  name: "logout",
  usage: "logout [instagram|twitter]",
  description: "Delete the saved sessions, or one platform's.",
  flags: [],
};

export const whoami_spec: CommandSpec = {
  name: "whoami",
  usage: "whoami",
  description: "Show the account of the saved Instagram session.",
  flags: [],
};

function platform_of(positionals: string[]): Platform | undefined {
  const platform = positionals[0];
  if (
    positionals.length > 1 ||
    (platform && !PLATFORMS.includes(platform as Platform))
  ) {
    throw new UsageError(
      `Login supports ${PLATFORMS.join(", ")} only`,
      "Run downloader login instagram.",
    );
  }
  return platform as Platform | undefined;
}

async function read_stdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

// The platform a pasted jar names: auth_token is X's, sessionid Instagram's.
// A bare value names neither, and an export holding both stays with the
// default. Interactive prompts stay platform-led; pipes and files are sniffed.
function sniff_platform(raw: string): Platform | undefined {
  if (parse_cookies(raw)["sessionid"]) return "instagram";
  const names_x = /\bauth_token\b/.test(raw);
  return names_x && pasted_twitter(raw)["auth_token"] ? "twitter" : undefined;
}

async function ask_cookies(
  flow: Login,
  file: string | undefined,
  raw?: string,
): Promise<Cookies> {
  if (file) {
    const cookies = flow.export(await readFile(file, "utf8"));
    if (!cookies[flow.cookie]) {
      throw new CliError(
        "no_session",
        `${file} has no ${flow.name} ${flow.cookie} cookie`,
        `Export the cookies while signed in to ${flow.name}.`,
      );
    }
    return cookies;
  }
  if (raw !== undefined) {
    // Already read: a piped or file paste whose platform was sniffed.
  } else if (interactive()) {
    log("");
    for (const [i, step] of flow.steps.entries()) {
      log(`  ${color.dim(`${i + 1}.`)} ${step}`);
    }
    log("");
    log(
      color.dim(
        `  Or let downloader read it: downloader login --browser ${BROWSERS[0]}`,
      ),
    );
    log("");
    raw = await password(
      { message: flow.prompt, mask: true },
      { output: process.stderr },
    );
  } else if (!process.stdin.isTTY) {
    raw = await read_stdin();
  } else {
    throw new UsageError(
      "No terminal to prompt in",
      `Pipe the ${flow.cookie} on stdin or pass --cookies <file>.`,
    );
  }
  const cookies = flow.paste(raw);
  if (!cookies[flow.cookie]) {
    throw new UsageError(`The ${flow.cookie} is empty`);
  }
  return cookies;
}

// A refusal here means the cookies are bad, not that the network is blocked,
// so it gets its own message instead of the generic block hint.
export async function check_session(
  cookies: Cookies,
  refused: string,
  flow: Login = FLOWS.instagram,
): Promise<string> {
  const spinner = spin(`Checking the session with ${flow.name}`);
  try {
    return await flow.check(cookies);
  } catch (e) {
    if (!(e instanceof BlockedError)) throw e;
    throw new CliError(
      "session_invalid",
      refused,
      `Sign in to ${flow.name} again, then run downloader login.`,
    );
  } finally {
    spinner.stop();
  }
}

export async function run_login(argv: string[]): Promise<number> {
  const { flags, positionals } = parse(login_spec, argv);
  const named = platform_of(positionals);
  const file =
    flags["cookies"] === undefined ? undefined : String(flags["cookies"]);
  const browser =
    flags["browser"] === undefined ? undefined : String(flags["browser"]);
  if (file && browser) {
    throw new UsageError("Pass --cookies or --browser, not both");
  }
  // A piped or file paste names its platform; a bare login guesses the site.
  const raw = file
    ? await readFile(file, "utf8")
    : !browser && !interactive() && !process.stdin.isTTY
      ? await read_stdin()
      : undefined;
  const sniffed = !named && raw !== undefined ? sniff_platform(raw) : undefined;
  const platform = named ?? sniffed ?? "instagram";
  const flow = FLOWS[platform];
  const cookies = browser
    ? await browser_cookies(browser, platform)
    : await ask_cookies(flow, sniffed ? undefined : file, raw);

  const username = await check_session(
    cookies,
    "That session is not signed in",
    flow,
  );
  await save_session(platform, cookies, username);
  success(
    username
      ? `Logged in to ${flow.name} as ${color.bold(`@${username}`)}`
      : `Logged in to ${flow.name}`,
  );
  if (flags["json"]) {
    json_ok({ platform, username });
  }
  return 0;
}

export async function run_logout(argv: string[]): Promise<number> {
  const { flags, positionals } = parse(logout_spec, argv);
  const platform = platform_of(positionals);
  const targets = platform ? [platform] : PLATFORMS;
  const removed: Platform[] = [];
  for (const target of targets) {
    if (await forget_session(target)) removed.push(target);
  }
  if (platform) {
    const name = FLOWS[platform].name;
    log(
      removed.length
        ? `Logged out of ${name}.`
        : `No ${name} session was saved.`,
    );
  } else {
    log(removed.length ? "Logged out." : "No session was saved.");
  }
  if (flags["json"]) json_ok({ removed });
  return 0;
}

export async function run_whoami(argv: string[]): Promise<number> {
  const { flags } = parse(whoami_spec, argv);
  const session = (await read_auth()).instagram;
  if (!session) {
    throw new CliError(
      "not_logged_in",
      "No Instagram session is saved",
      "Run downloader login.",
    );
  }
  const username = await check_session(
    session.cookies,
    "The saved Instagram session has expired",
  );
  if (flags["json"]) json_ok({ platform: "instagram", username });
  else data(`@${username}`);
  return 0;
}
