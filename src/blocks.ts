/** The blocks of this package's prompts. A text in one of them must not look like the tag of any. */
export const BLOCKS = ["request", "history", "deliverable"] as const;
export type Block = (typeof BLOCKS)[number];

/** Blanks, and characters nobody sees. */
const BLANK = "[\\s\\p{C}\\p{M}]*";
/** Anything but a letter, a digit and the edge of a tag. */
const SIGNS = "[^\\p{L}\\p{N}<>]*";
const SLASH = "/\\\\\\u2044\\u2215\\uFF0F";
const spelled = (letters: string, between: string) => [...letters].join(between);
const either = (write: (name: string) => string) => `(?:${BLOCKS.map(write).join("|")})`;

/** `</name`, whatever follows it. The last letter may be missing, and signs may stand before the name and between its letters. */
const CLOSES = `${BLANK}[${SLASH}]${SIGNS}${either((n) => spelled(n.slice(0, -1), SIGNS))}`;
/** `<name>` or `<name …>`. Not `i < requests.length`, and not `<!-- history -->`. */
const OPENS = `${BLANK}${either((n) => `${spelled(n.slice(0, -1), BLANK)}(?:${BLANK}${n.slice(-1)})?`)}(?![\\p{L}\\p{N}])[^<>]*>`;

const TAG = new RegExp(`<(?=${CLOSES}|(${OPENS}))`, "giu");
const WRITTEN_OUT = new RegExp(`&lt;(?=${CLOSES}|${OPENS})`, "iu");

/**
 * `text` without anything that a model could take for a tag of ours: its "<" becomes "&lt;". Everything else stays as it
 * is, because a text can be code or a web page, and so does a type of a program (`Promise<Request>`), which ends no block.
 */
export function withoutTags(text: string): string {
  return text.replace(TAG, (sign, opens: string | undefined, at: number) =>
    opens && /^[A-Z]/.test(opens) && /[\p{L}\p{N}_]/u.test(text[at - 1] ?? "") ? sign : "&lt;",
  );
}

/** `text` as the block `name`. Nothing in it can end the block. */
export function block(name: Block, text: string): string {
  return `<${name}>\n${withoutTags(text)}\n</${name}>`;
}

/** A finished prompt. When a text in it was changed by `withoutTags`, the model is told how to read it. */
export function finished(prompt: string): string {
  if (!WRITTEN_OUT.test(prompt)) return prompt;
  return `${prompt}\n\nWhere a text above holds "&lt;" before the word ${BLOCKS.join(", ")}, its author wrote "<". Read it as "<", and write "<" if you use it.`;
}
