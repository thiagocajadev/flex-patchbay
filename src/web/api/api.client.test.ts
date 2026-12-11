import { describe, expect, it } from "vitest";
import { createApiClient, watchLockout } from "./api.client.ts";

function fakeFetch(
  answer: () => Response,
): typeof fetch & { calls: RequestInit[]; paths: string[] } {
  const calls: RequestInit[] = [];
  const paths: string[] = [];
  const fetchApi = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      paths.push(String(input));
      calls.push(init ?? {});

      return answer();
    },
    { calls, paths },
  );

  return fetchApi as typeof fetch & { calls: RequestInit[]; paths: string[] };
}

describe("createApiClient", () => {
  it("unwraps the data of a success envelope", async () => {
    const fetchApi = fakeFetch(() =>
      Response.json({ ok: true, meta: { action: "server.read" }, data: { version: "0.4.0" } }),
    );
    const client = createApiClient(fetchApi);

    const expected = { isOk: true, value: { version: "0.4.0" } };
    const actual = await client("GET", "/api/server");

    expect(actual).toEqual(expected);
  });

  it("returns the problem of an error envelope with its issues", async () => {
    const error = {
      status: 400,
      title: "The settings were not saved",
      detail: "settings.json (routes[0]): bad. Fix: fix it",
      errors: [{ field: "routes[0]", reason: "bad", fix: "fix it" }],
    };
    const fetchApi = fakeFetch(() => Response.json({ ok: false, error }, { status: 400 }));
    const client = createApiClient(fetchApi);

    const expected = { isOk: false, problem: error };
    const actual = await client("PUT", "/api/routes", { routes: [] });

    expect(actual).toEqual(expected);
  });

  it("sends a body as JSON and none on a GET", async () => {
    const fetchApi = fakeFetch(() => Response.json({ ok: true, data: null }));
    const client = createApiClient(fetchApi);

    await client("PUT", "/api/keys/ZAI_API_KEY", { value: "secret" });
    await client("GET", "/api/settings");

    const expectedBody = '{"value":"secret"}';
    const actualBody = fetchApi.calls[0]?.body;
    const actualGetBody = fetchApi.calls[1]?.body;

    expect(actualBody).toBe(expectedBody);
    expect(actualGetBody).toBeUndefined();
  });

  it("reports an unreachable server with status 0", async () => {
    const fetchApi = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const client = createApiClient(fetchApi);

    const expectedStatus = 0;
    const actual = await client("GET", "/api/settings");
    const actualStatus = actual.isOk ? undefined : actual.problem.status;

    expect(actualStatus).toBe(expectedStatus);
  });

  it("describes a response that is not an envelope by its HTTP status", async () => {
    const fetchApi = fakeFetch(() => new Response("Not Found", { status: 404 }));
    const client = createApiClient(fetchApi);

    const expected = { isOk: false, problem: { status: 404, title: "", detail: "HTTP 404" } };
    const actual = await client("GET", "/api/missing");

    expect(actual).toEqual(expected);
  });

  it("sends the same-origin cookie and no token, and never asks for a session", async () => {
    const fetchApi = fakeFetch(() => Response.json({ ok: true, data: null }));
    const client = createApiClient(fetchApi);

    await client("GET", "/api/settings");
    const [call] = fetchApi.calls;
    const actualHeaders = Object.keys((call?.headers ?? {}) as Record<string, string>);

    const expectedCredentials = "same-origin";
    const expectedPaths = ["/api/settings"];

    expect(call?.credentials).toBe(expectedCredentials);
    expect(actualHeaders).not.toContain("x-flex-patchbay-token");
    expect(fetchApi.paths).toEqual(expectedPaths);
  });

  it("returns a 401 as the problem and tells the page it is locked out", async () => {
    const refusal = { status: 401, title: "The request was refused", detail: "no session" };
    const fetchApi = fakeFetch(() => Response.json({ ok: false, error: refusal }, { status: 401 }));
    const client = createApiClient(fetchApi);
    let lockouts = 0;
    const unwatch = watchLockout(() => {
      lockouts += 1;
    });

    const actual = await client("GET", "/api/status");
    unwatch();
    await client("GET", "/api/status");

    const expected = { isOk: false, problem: refusal };
    const expectedLockouts = 1;

    expect(actual).toEqual(expected);
    expect(lockouts).toBe(expectedLockouts);
  });
});
