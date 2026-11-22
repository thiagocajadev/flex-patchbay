import { describe, expect, it } from "vitest";
import { TEXT_EN, type TextKey } from "./text.en.ts";
import { CATALOGS, formatText, listPlaceholders } from "./text.format.ts";

const KEYS = Object.keys(TEXT_EN) as TextKey[];

describe("text catalogs", () => {
  it("gives every key the same placeholders in English and in Portuguese", () => {
    const expectedMismatches: string[] = [];
    const actualMismatches = KEYS.filter(
      (key) =>
        listPlaceholders(CATALOGS.en[key]).join() !==
        listPlaceholders(CATALOGS["pt-BR"][key]).join(),
    );

    expect(actualMismatches).toEqual(expectedMismatches);
  });

  it("has no empty text in either language", () => {
    const expectedEmpty: string[] = [];
    const actualEmpty = KEYS.filter(
      (key) => CATALOGS.en[key].trim() === "" || CATALOGS["pt-BR"][key].trim() === "",
    );

    expect(actualEmpty).toEqual(expectedEmpty);
  });

  it("fills placeholders and leaves an unknown one visible", () => {
    const expectedFilled = "Remover a chave salva GROQ_API_KEY? Clique de novo para confirmar.";
    const expectedUnfilled = "{count} models";
    const actualFilled = formatText("pt-BR", "providers.removeKeyConfirm", {
      name: "GROQ_API_KEY",
    });
    const actualUnfilled = formatText("en", "providers.models");

    expect(actualFilled).toBe(expectedFilled);
    expect(actualUnfilled).toBe(expectedUnfilled);
  });
});
