import { describe, expect, it } from "vitest";
import { createApiClient } from "./api.client.ts";

function fakeFetch(answer: () => Response): typeof fetch & { calls: RequestInit[] } {
  const calls: RequestInit[] = [];
  const fetchApi = Object.assign(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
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
});
