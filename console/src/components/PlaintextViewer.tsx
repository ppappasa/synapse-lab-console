import { Terminal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockFooter,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import type { AdminSkillFileContentResponse } from "../lib/api-client";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { fileLanguage } from "../lib/code-language";
import { CodeCopyButton } from "./CodeCopyButton";
import { CodeText } from "./CodeText";

export interface PlaintextViewerProps {
  file: AdminSkillFileContentResponse;
  lang?: ConsoleLanguage;
  onClose: () => void;
}

/** One bundled file as plain text. Fetching it was already recorded in the audit log. */
export function PlaintextViewer({ file, lang = "ko", onClose }: PlaintextViewerProps) {
  const t = getMessages(lang);
  const path = `${file.skillName}/${file.path}`;
  return (
    <CodeBlock size="sm" className="mt-3">
      <CodeBlockHeader>
        <CodeBlockTitle title={path}>
          <Terminal aria-hidden="true" />
          {path}
        </CodeBlockTitle>
        <CodeBlockActions>
          {typeof file.content === "string" && <CodeCopyButton value={file.content} lang={lang} />}
          <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label={t.skills.closeFileAria}>
            <X aria-hidden="true" />
          </Button>
        </CodeBlockActions>
      </CodeBlockHeader>
      {typeof file.content === "string" ? (
        <CodeText
          text={file.content}
          language={fileLanguage(file.path, file.content)}
          data-testid="skill-file-content"
          aria-label={path}
          className="max-h-96"
        />
      ) : (
        <p className="px-2.5 py-2 text-muted-foreground">{t.skills.binaryHidden}</p>
      )}
      <CodeBlockFooter className="flex-wrap gap-x-3 gap-y-0.5">
        <span className="font-mono break-all">SHA-256 {file.sha256}</span>
        <span>{t.skills.fileViewAuditNotice}</span>
      </CodeBlockFooter>
    </CodeBlock>
  );
}
