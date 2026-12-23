import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";

/**
 * Copies the text of a `CodeBlock` as it is stored; goes in its `CodeBlockActions`. It stands in for
 * shadcn/ui's `CodeBlockCopyButton`, which speaks English only and says nothing when copying fails.
 */
export function CodeCopyButton({ value, lang = "ko" }: { value: string; lang?: ConsoleLanguage }) {
  const t = getMessages(lang);
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  useEffect(() => {
    if (result !== "copied") return;
    const timer = setTimeout(() => setResult(null), 2000);
    return () => clearTimeout(timer);
  }, [result]);

  async function copy() {
    try {
      // `clipboard` is missing outside a secure context, such as plain HTTP on an intranet.
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(value);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  }

  return (
    <>
      <span
        role="status"
        // Over the code itself, where the actions float, the words need a face of their own.
        className="rounded-md px-1.5 text-xs text-muted-foreground empty:hidden [[data-slot=code-block]>[data-slot=code-block-actions]>&]:bg-background"
      >
        {result === "copied" ? t.common.codeCopied : result === "failed" ? t.common.codeCopyFailed : ""}
      </span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t.common.codeCopy}
        title={t.common.codeCopy}
        onClick={() => void copy()}
      >
        {result === "copied" ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
      </Button>
    </>
  );
}
