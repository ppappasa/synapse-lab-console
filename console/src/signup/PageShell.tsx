import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { BrandHeading } from "../components/BrandHeading";
import { LANGUAGE_OPTIONS, LanguageSwitch } from "../components/LanguageSwitch";
import type { SignupLanguage } from "./messages";

/**
 * The frame of every open account page: the title, the language control and one card.
 */
export function PageShell({
  title,
  subtitle,
  language,
  languageLabel,
  onLanguage,
  children,
}: {
  title: string;
  subtitle: string;
  language: SignupLanguage;
  languageLabel: string;
  onLanguage: (next: SignupLanguage) => void;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen bg-background px-6 py-10 text-sm text-foreground">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <BrandHeading title={title} subtitle={subtitle} />
          <LanguageSwitch
            value={language}
            onChange={onLanguage}
            label={languageLabel}
            options={LANGUAGE_OPTIONS}
          />
        </div>
        <Card className="[--card-spacing:--spacing(6)]">
          <CardContent>{children}</CardContent>
        </Card>
      </div>
    </main>
  );
}
