type ProviderMarkView = { initials: string; hue: number };

// why: letters and a hue identify a provider without using its logo, which is a trademark (developer, 2026-11-26)
const PRESET_MARKS: Readonly<Record<string, ProviderMarkView>> = {
  "nvidia-nim": { initials: "NV", hue: 140 },
  openrouter: { initials: "OR", hue: 275 },
  mistral: { initials: "MI", hue: 60 },
  cerebras: { initials: "CB", hue: 15 },
  cloudflare: { initials: "CF", hue: 50 },
  google: { initials: "GG", hue: 245 },
  zai: { initials: "Z", hue: 205 },
  "google-paid": { initials: "GP", hue: 245 },
  openai: { initials: "OA", hue: 165 },
  "azure-openai": { initials: "AZ", hue: 220 },
  ollama: { initials: "OL", hue: 0 },
  deepseek: { initials: "DS", hue: 230 },
  moonshot: { initials: "KI", hue: 300 },
  xai: { initials: "XA", hue: 0 },
  anthropic: { initials: "AN", hue: 35 },
};
const MAX_INITIALS = 2;
const HUE_TURN = 360;
const HASH_MULTIPLIER = 31;
const WORD_SEPARATOR = /[\s._-]+/;

function deriveProviderMark(id: string, label: string): ProviderMarkView {
  const preset = PRESET_MARKS[id];
  const mark = preset ?? { initials: deriveInitials(label || id), hue: deriveHue(id) };

  return mark;
}

// why: two words give their first letters, one word gives its first two, so "My Gateway" reads MG and "localai" reads LO
function deriveInitials(name: string): string {
  const words = name.split(WORD_SEPARATOR).filter((word) => word !== "");
  const letters =
    words.length >= MAX_INITIALS
      ? words.slice(0, MAX_INITIALS).map((word) => word[0] ?? "")
      : [...(words[0] ?? "?")].slice(0, MAX_INITIALS);
  const initials = letters.join("").toUpperCase();

  return initials;
}

function deriveHue(id: string): number {
  const hash = [...id].reduce(
    (total, character) => (total * HASH_MULTIPLIER + (character.codePointAt(0) ?? 0)) % HUE_TURN,
    0,
  );

  return hash;
}

export type { ProviderMarkView };
export { deriveProviderMark };
