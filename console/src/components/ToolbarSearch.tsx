import type { ReactNode } from "react";
import { SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Input } from "@/components/ui/input";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";

interface ToolbarSearchProps {
  value: string;
  onChange: (value: string) => void;
  /** Runs the search with the trimmed text, on Enter (never mid-composition) or `조회`. */
  onSubmit: (query: string) => void;
  placeholder: string;
  ariaLabel: string;
  lang?: ConsoleLanguage;
}

/** The search box every list toolbar ends with, joined to its magnifier button (`조회`). */
export function ToolbarSearch({
  value,
  onChange,
  onSubmit,
  placeholder,
  ariaLabel,
  lang = "ko",
}: ToolbarSearchProps) {
  const t = getMessages(lang);
  return (
    <ButtonGroup className="w-full max-w-[340px]">
      <Input
        type="search"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !isImeComposing(e)) onSubmit(value.trim());
        }}
      />
      <Button
        variant="outline"
        size="icon"
        aria-label={t.common.query}
        title={t.common.query}
        onClick={() => onSubmit(value.trim())}
      >
        <SearchIcon aria-hidden="true" />
      </Button>
    </ButtonGroup>
  );
}

/** The bar under a page's header: filter buttons first, then the search. */
export function ListToolbar({ children }: { children: ReactNode }) {
  return (
    <div className="border-b border-[var(--border-default)] px-6 py-3">
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
