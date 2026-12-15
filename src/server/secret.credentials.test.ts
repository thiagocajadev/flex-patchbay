import { afterEach, describe, expect, it } from "vitest";
import { createSystemCredentialStore } from "./secret.credentials.ts";

const HELPER_TEST_TIMEOUT_MS = 60_000;
// why: a target of its own per run, so the test never touches Retranca's entry or another run's
const TARGET = `flex-patchbay-test-${process.pid}/credential-check`;
const SECRET = "test-secret-ção-0123456789";

describe.skipIf(process.platform !== "win32")("Windows credential store", () => {
  const store = createSystemCredentialStore();

  afterEach(async () => {
    await store.remove(TARGET);
  });

  it(
    "writes, checks and removes a generic credential",
    async () => {
      await store.write(TARGET, SECRET);
      const actualSame = await store.check(TARGET, SECRET);
      const actualOther = await store.check(TARGET, "another-secret");
      const actualRemoved = await store.remove(TARGET);
      const actualAfter = await store.check(TARGET, SECRET);
      const actualRemovedAgain = await store.remove(TARGET);

      expect(actualSame).toBe("match");
      expect(actualOther).toBe("differs");
      expect(actualRemoved).toBe(true);
      expect(actualAfter).toBe("absent");
      expect(actualRemovedAgain).toBe(false);
    },
    HELPER_TEST_TIMEOUT_MS,
  );

  it(
    "never creates or changes an entry while it checks",
    async () => {
      const actualFirst = await store.check(TARGET, SECRET);
      const actualSecond = await store.check(TARGET, SECRET);

      await store.write(TARGET, SECRET);
      await store.check(TARGET, "another-secret");
      const actualKept = await store.check(TARGET, SECRET);

      expect(actualFirst).toBe("absent");
      expect(actualSecond).toBe("absent");
      expect(actualKept).toBe("match");
    },
    HELPER_TEST_TIMEOUT_MS,
  );
});
