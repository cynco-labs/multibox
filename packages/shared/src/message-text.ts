import { Predicate } from "effect";

const MAX_SEARCHABLE_CHARS = 20_000;

export function cutText(text: string, maxChars: number) {
  return text.slice(0, maxChars).replace(/[\uD800-\uDBFF]$/, "");
}

export function searchableText(parts: readonly unknown[]) {
  return cutText(parts
    .flatMap((part) => Predicate.isObject(part) && part.type === "text" && Predicate.isString(part.text) ? [part.text] : [])
    .join("\n\n")
    .trim(), MAX_SEARCHABLE_CHARS);
}
