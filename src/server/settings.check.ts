import type { SettingsError, SettingsResult } from "./settings.contract.ts";

type Located = { file: string; keyPath: string };

type FieldRule = { expectation: string; isValid: (value: unknown) => boolean };

type FieldCheck = { field: string; value: unknown; rule: FieldRule };

type UniqueCheck = { field: string; value: string; seenValues: ReadonlySet<string> };

function checkObject(
  located: Located,
  value: unknown,
  allowedFields: readonly string[],
): SettingsError | undefined {
  const isObject = typeof value === "object" && value !== null && !Array.isArray(value);

  if (!isObject) {
    return describeInvalid(located, value, `an object with ${allowedFields.join(", ")}`);
  }

  const unknownField = Object.keys(value).find((field) => !allowedFields.includes(field));

  if (unknownField === undefined) {
    return undefined;
  }

  const unknownFieldError = {
    file: located.file,
    key: joinKeyPath(located, unknownField),
    reason: `"${unknownField}" is not a known field`,
    fix: `remove it, or use one of: ${allowedFields.join(", ")}`,
  };

  return unknownFieldError;
}

function checkField(located: Located, check: FieldCheck): SettingsError | undefined {
  if (check.rule.isValid(check.value)) {
    return undefined;
  }

  const fieldLocated = { file: located.file, keyPath: joinKeyPath(located, check.field) };
  const fieldError = describeInvalid(fieldLocated, check.value, check.rule.expectation);

  return fieldError;
}

function checkUnique(located: Located, check: UniqueCheck): SettingsError | undefined {
  if (!check.seenValues.has(check.value)) {
    return undefined;
  }

  const duplicate = {
    file: located.file,
    key: joinKeyPath(located, check.field),
    reason: `"${check.value}" appears more than once`,
    fix: `keep one entry with the ${check.field} "${check.value}" and merge the others into it`,
  };

  return duplicate;
}

function describeInvalid(located: Located, value: unknown, expectation: string): SettingsError {
  const invalid = {
    file: located.file,
    key: located.keyPath,
    reason: `found ${describeValue(value)}, expected ${expectation}`,
    fix: `set it to ${expectation}`,
  };

  return invalid;
}

function describeValue(value: unknown): string {
  const described = value === undefined ? "no value" : JSON.stringify(value);

  return described;
}

function joinKeyPath(located: Located, field: string): string {
  const keyPath = located.keyPath === "" ? field : `${located.keyPath}.${field}`;

  return keyPath;
}

function failSettings<Value>(error: SettingsError): SettingsResult<Value> {
  const failed: SettingsResult<Value> = { isOk: false, error };

  return failed;
}

export type { FieldRule, Located };
export { checkField, checkObject, checkUnique, describeInvalid, describeValue, failSettings };
