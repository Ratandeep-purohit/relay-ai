export function normalizeInstruction(instruction: string): string {
  return instruction.normalize("NFKC").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
}

export function normalizeForMatching(instruction: string): string {
  return normalizeInstruction(instruction).toLocaleLowerCase("en-US");
}

export function cleanPhrase(value: string): string {
  return value.replace(/^[\s,;:.!?]+|[\s,;:.!?]+$/g, "").replace(/^(?:the|a|an|their|his|her|its|this|that)\s+/i, "").trim();
}

export function titleCase(value: string): string {
  return value.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
