import { createContext, Fragment, useContext, type ReactNode } from "react";
import { lexer, type Token, type Tokens } from "marked";
import { CodeBlock, CodeBlockActions } from "@/components/ui/code-block";
import { CodeCopyButton } from "../components/CodeCopyButton";
import { CodeText } from "../components/CodeText";
import { fenceLanguage } from "./code-language";
import type { ConsoleLanguage } from "./i18n";

/**
 * Markdown written by users, drawn as React elements (ADR-0062). `marked` only splits the text into
 * tokens; its HTML output is never used, so nothing here can inject markup:
 *
 * - raw HTML is shown as the characters it was written with;
 * - images are never loaded, only named;
 * - a link opens only for `http`, `https` and in-page `#` targets, anything else stays text.
 */

export interface MarkdownHeading {
  id: string;
  text: string;
  depth: number;
}

export interface MarkdownDocument {
  tokens: Token[];
  headings: MarkdownHeading[];
}

/** The `---` block at the top of a skill file is data about it, not part of the text. */
export function stripFrontMatter(source: string): string {
  const match = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  return match ? source.slice(match[0].length) : source;
}

/** The entities `marked` leaves in place, which a text node would otherwise show as written. */
const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": "\u00a0",
};
const decode = (text: string) =>
  text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity);

function plainText(tokens: readonly Token[] | undefined): string {
  return (tokens ?? [])
    .map((token) => {
      const nested = (token as { tokens?: Token[] }).tokens;
      if (nested?.length) return plainText(nested);
      const text = (token as { text?: string }).text ?? "";
      return token.type === "codespan" ? text : decode(text);
    })
    .join("");
}

/** Splits a document into tokens; `idPrefix` keeps heading IDs apart from the page's own. */
export function parseMarkdown(source: string, idPrefix: string): MarkdownDocument {
  const tokens = lexer(source, { gfm: true });
  const headings: MarkdownHeading[] = [];
  for (const token of tokens) {
    if (token.type !== "heading") continue;
    headings.push({
      id: `${idPrefix}-${headings.length}`,
      text: plainText(token.tokens),
      depth: (token as Tokens.Heading).depth,
    });
  }
  return { tokens, headings };
}

/** The address when a link may open, else `null`. */
export function safeHref(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function inline(tokens: readonly Token[] | undefined): ReactNode {
  return (tokens ?? []).map((token, index) => <Fragment key={index}>{inlineToken(token)}</Fragment>);
}

function inlineToken(token: Token): ReactNode {
  switch (token.type) {
    case "strong":
      return <strong>{inline(token.tokens)}</strong>;
    case "em":
      return <em>{inline(token.tokens)}</em>;
    case "del":
      return <del>{inline(token.tokens)}</del>;
    case "codespan":
      return <code>{(token as Tokens.Codespan).text}</code>;
    case "br":
      return <br />;
    case "link": {
      const link = token as Tokens.Link;
      const href = safeHref(link.href);
      return href ? (
        <a href={href} target="_blank" rel="noopener noreferrer nofollow">
          {inline(link.tokens)}
        </a>
      ) : (
        inline(link.tokens)
      );
    }
    case "image": {
      const image = token as Tokens.Image;
      return <span className="md-image">{decode(image.text) || image.href}</span>;
    }
    case "html":
      return (token as Tokens.HTML).raw;
    case "escape":
      return decode((token as Tokens.Escape).text);
    default: {
      const nested = (token as { tokens?: Token[] }).tokens;
      if (nested?.length) return inline(nested);
      return decode((token as { text?: string }).text ?? token.raw);
    }
  }
}

/** The console's language, for the copy button of a code block however deep it sits. */
const PageLanguage = createContext<ConsoleLanguage>("ko");

function Fence({ code }: { code: Tokens.Code }) {
  const lang = useContext(PageLanguage);
  return (
    <CodeBlock>
      <CodeBlockActions>
        <CodeCopyButton value={code.text} lang={lang} />
      </CodeBlockActions>
      <CodeText text={code.text} language={fenceLanguage(code.lang)} />
    </CodeBlock>
  );
}

function listItem(item: Tokens.ListItem, index: number): ReactNode {
  // The box is drawn below from `checked`; newer parsers also hand it over as a token.
  const body = item.tokens.filter((token) => token.type !== "checkbox");
  return (
    <li key={index} className={item.task ? "md-task" : undefined}>
      {item.task && <input type="checkbox" checked={item.checked ?? false} readOnly disabled />}
      <div>{blocks(body, [])}</div>
    </li>
  );
}

function blocks(tokens: readonly Token[], headings: readonly MarkdownHeading[]): ReactNode {
  let heading = 0;
  return tokens.map((token, index) => {
    switch (token.type) {
      case "space":
      case "def":
        return null;
      case "heading": {
        const { depth } = token as Tokens.Heading;
        // The page's own title is the h1, so the document starts one level below it.
        const Tag = `h${Math.min(depth + 1, 6)}` as "h2" | "h3" | "h4" | "h5" | "h6";
        return (
          <Tag key={index} id={headings[heading++]?.id} tabIndex={-1} data-depth={depth}>
            {inline(token.tokens)}
          </Tag>
        );
      }
      case "paragraph":
        return <p key={index}>{inline(token.tokens)}</p>;
      case "code":
        return (
          <Fence key={index} code={token as Tokens.Code} />
        );
      case "blockquote":
        return <blockquote key={index}>{blocks(token.tokens ?? [], [])}</blockquote>;
      case "list": {
        const list = token as Tokens.List;
        const items = list.items.map(listItem);
        return list.ordered ? (
          <ol key={index} start={typeof list.start === "number" ? list.start : undefined}>
            {items}
          </ol>
        ) : (
          <ul key={index}>{items}</ul>
        );
      }
      case "table": {
        const table = token as Tokens.Table;
        return (
          <div key={index} className="md-table" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {table.header.map((cell, i) => (
                    <th key={i} scope="col">
                      {inline(cell.tokens)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, i) => (
                      <td key={i}>{inline(cell.tokens)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "hr":
        return <hr key={index} />;
      case "html":
        return (
          <p key={index} className="md-raw">
            {token.raw.trimEnd()}
          </p>
        );
      default:
        return <Fragment key={index}>{inlineToken(token)}</Fragment>;
    }
  });
}

/** Draws a parsed document. Styles: `.md` in `tokens.css`. */
export function MarkdownBody({
  document,
  lang = "ko",
}: {
  document: MarkdownDocument;
  lang?: ConsoleLanguage;
}) {
  return (
    <PageLanguage value={lang}>
      <div className="md">{blocks(document.tokens, document.headings)}</div>
    </PageLanguage>
  );
}
