export type Call = {
  url: string;
  headers: Headers;
  body: string;
};

export type Stub = {
  calls: Call[];
  // Answers each request; a test swaps it between calls.
  route: (call: Call) => Response | Promise<Response>;
  restore(): void;
};

// A fetch that records each request and answers through a swappable route, for
// the responses a cassette cannot hold: a signed-in session's replies can only
// be shaped by hand.
export function install_stub(
  route: Stub["route"] = () => new Response(null, { status: 404 }),
): Stub {
  const real = globalThis.fetch;
  const stub: Stub = {
    calls: [],
    route,
    restore: () => {
      globalThis.fetch = real;
    },
  };
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const call: Call = {
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(init?.headers),
      body: init?.body ? String(init.body) : "",
    };
    stub.calls.push(call);
    return stub.route(call);
  }) as typeof fetch;
  return stub;
}
