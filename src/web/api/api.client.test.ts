import { describe, expect, it } from "vitest";
import { createApiClient } from "./api.client.ts";

const SESSION_TOKEN = "page-token";

function fakeFetch(answer: () => Response): typeof fetch & { calls: RequestInit[] } {
  const calls: RequestInit[] = [];
  const fetchApi = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/session") {
        return Response.json({ ok: true, data: { token: SESSION_TOKEN } });
      }

      calls.push(init ?? {});

      return answer();
    },
    { calls },
  );

  return fetchApi as typeof fetch & { calls: RequestInit[] };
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

    await client("PUT", "/api/keys/GROQ_API_KEY", { value: "secret" });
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

  it("sends the session token on every call and fetches a new one once after a 401", async () => {
    let refusals = 1;
    const fetchApi = fakeFetch(() => {
      if (refusals > 0) {
        refusals -= 1;

        return Response.json(
          { ok: false, error: { status: 401, title: "refused", detail: "token" } },
          { status: 401 },
        );
      }

      return Response.json({ ok: true, data: null });
    });
    const client = createApiClient(fetchApi);

    const actual = await client("GET", "/api/settings");
    const actualHeaders = fetchApi.calls.map(
      (call) => (call.headers as Record<string, string>)["x-flex-patchbay-token"],
    );

    expect(actual.isOk).toBe(true);
    expect(actualHeaders).toEqual([SESSION_TOKEN, SESSION_TOKEN]);
  });
});

describe("createApiClient session", () => {
  it("shares one session request between concurrent first calls", async () => {
    let sessionCalls = 0;
    const fetchApi = (async (input: RequestInfo | URL) => {
      if (String(input) === "/api/session") {
        sessionCalls += 1;

        return Response.json({ ok: true, data: { token: "shared" } });
      }

      return Response.json({ ok: true, data: null });
    }) as typeof fetch;
    const client = createApiClient(fetchApi);

    await Promise.all([client("GET", "/api/settings"), client("GET", "/api/status")]);

    expect(sessionCalls).toBe(1);
  });

  it("returns a failed session as the problem and asks again on the next call", async () => {
    let sessionCalls = 0;
    const fetchApi = (async (input: RequestInfo | URL) => {
      if (String(input) === "/api/session") {
        sessionCalls += 1;

        return sessionCalls === 1
          ? Response.json(
              { ok: false, error: { status: 503, title: "down", detail: "vault locked" } },
              { status: 503 },
            )
          : Response.json({ ok: true, data: { token: "later" } });
      }

      return Response.json({ ok: true, data: "fine" });
    }) as typeof fetch;
    const client = createApiClient(fetchApi);

    const first = await client("GET", "/api/settings");
    const second = await client("GET", "/api/settings");

    expect(first).toMatchObject({ isOk: false, problem: { status: 503 } });
    expect(second).toEqual({ isOk: true, value: "fine" });
  });
});
