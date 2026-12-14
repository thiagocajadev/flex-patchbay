import { addBindings, type KeyRing, readOrigin } from "./key.binding.ts";
import {
  fillBaseUrl,
  listUnboundVariables,
  type Provider,
  type ProviderRegistry,
} from "./provider.registry.ts";

// why: a test's keys stand for keys the person saved for the providers the test names, so every pair those providers need is bound as the page would bind it
function keyRingOf(
  values: Readonly<Record<string, string>>,
  providers: Iterable<Provider> | ProviderRegistry = [],
): KeyRing {
  const unbound: KeyRing = { values, bindings: {} };
  const list = providers instanceof Map ? [...providers.values()] : [...providers];
  const entries = list.flatMap((provider) => {
    const origin = readOrigin(fillBaseUrl(provider, values));

    return listUnboundVariables(provider, unbound).map((variable) => ({
      variable,
      origin,
      value: values[variable] ?? "",
    }));
  });
  const ring: KeyRing = { values, bindings: addBindings({}, entries) };

  return ring;
}

export { keyRingOf };
