import type { ComponentProps } from "react";
import { CodeBlockContent, CodeBlockLine } from "@/components/ui/code-block";
import { useHighlightedCode } from "@/hooks/use-highlighted-code";
import { canColour } from "../lib/code-language";

type CodeTextProps = Omit<ComponentProps<typeof CodeBlockContent>, "children"> & {
  text: string;
  /** From `fileLanguage` or `fenceLanguage`; `null` leaves the text in one colour. */
  language: string | null;
};

/**
 * The text of a `CodeBlock`, coloured by its language. The text is untrusted: it is only ever drawn
 * as text, and it shows plain until the colours arrive, or for good when it is too long for them.
 */
export function CodeText({ text, language, ...content }: CodeTextProps) {
  return language && canColour(text) ? (
    <ColouredText text={text} language={language} {...content} />
  ) : (
    <CodeBlockContent {...content}>{text}</CodeBlockContent>
  );
}

function ColouredText({ text, language, ...content }: CodeTextProps & { language: string }) {
  const lines = useHighlightedCode(text, language);
  return (
    <CodeBlockContent {...content}>
      {lines.map((line, index) => (
        <CodeBlockLine key={index}>{line}</CodeBlockLine>
      ))}
    </CodeBlockContent>
  );
}
