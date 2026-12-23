/** The names a file ending or a Markdown fence may use, and the language `lib/highlighter.tsx` knows. */
const LANGUAGES = new Map([
  ...["sh", "bash", "zsh", "shell"].map((name) => [name, "bash"] as const),
  ...["py", "python"].map((name) => [name, "python"] as const),
  ...["js", "mjs", "cjs", "javascript"].map((name) => [name, "javascript"] as const),
  ...["ts", "mts", "cts", "typescript"].map((name) => [name, "typescript"] as const),
  ...["yml", "yaml"].map((name) => [name, "yaml"] as const),
  ...["md", "markdown"].map((name) => [name, "markdown"] as const),
  ...["html", "htm"].map((name) => [name, "html"] as const),
  ...["diff", "patch"].map((name) => [name, "diff"] as const),
  ...["jsx", "tsx", "json", "css", "sql"].map((name) => [name, name] as const),
]);

/** Colouring runs while the page draws, so text beyond these sizes stays plain. */
const MAX_LENGTH = 100_000;
const MAX_LINE = 2_000;

/** The language of a fence's first word. The word is the author's, so only listed ones count. */
export function fenceLanguage(info: string | undefined): string | null {
  return LANGUAGES.get(info?.trim().split(/\s/, 1)[0]!.toLowerCase() ?? "") ?? null;
}

/** The language of a file, from its ending or, without one, from the `#!` line of a script. */
export function fileLanguage(path: string, text: string): string | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot > 0) return LANGUAGES.get(name.slice(dot + 1).toLowerCase()) ?? null;
  const shell = /^#!\S*(?:\/env )?\S*?(bash|zsh|sh|python)[\d.]*(?:\s|$)/.exec(text);
  return shell ? (LANGUAGES.get(shell[1]!) ?? null) : null;
}

export function canColour(text: string): boolean {
  return text.length <= MAX_LENGTH && text.split("\n").every((line) => line.length <= MAX_LINE);
}
