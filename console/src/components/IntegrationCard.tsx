import type { ReactNode } from "react";
import { CheckCircle2, Clock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsCard, SettingsRow, SettingsSection } from "./SettingsList";

export type IntegrationDialog = "edit" | "test" | "remove";

/** One line of what is set up. */
export interface IntegrationFact {
  label: string;
  value: ReactNode;
  testId?: string;
}

/** One connection of `설정 > 연동`: its state, what can be done with it and what is set up. */
export function IntegrationCard({
  name,
  words,
  configured,
  available,
  busy,
  facts,
  onOpen,
}: {
  /** Names the heading and the test ids. */
  name: "mail" | "sms";
  words: {
    heading: string;
    help: string;
    statusNone: string;
    statusUntested: string;
    statusAvailable: string;
    register: string;
    test: string;
    edit: string;
    remove: string;
  };
  configured: boolean;
  /** A test send passed since the last save. */
  available: boolean;
  busy: boolean;
  facts: IntegrationFact[];
  onOpen: (dialog: IntegrationDialog) => void;
}) {
  const Icon = available ? CheckCircle2 : Clock;
  const status = !configured
    ? words.statusNone
    : available
      ? words.statusAvailable
      : words.statusUntested;
  return (
    <SettingsSection id={`${name}-heading`} title={words.heading}>
      <SettingsCard>
        <SettingsRow
          label={
            <span data-testid={`${name}-status`} className="flex items-center gap-1.5">
              {configured && (
                <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              {status}
            </span>
          }
          help={words.help}
        >
          <div className="flex shrink-0 items-center gap-2">
            {configured ? (
              <>
                <Button variant="outline" disabled={busy} onClick={() => onOpen("test")}>
                  {words.test}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => onOpen("edit")}>
                  {words.edit}
                </Button>
                <Button
                  variant="destructive"
                  size="icon"
                  disabled={busy}
                  onClick={() => onOpen("remove")}
                  aria-label={words.remove}
                  title={words.remove}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </>
            ) : (
              <Button variant="default" disabled={busy} onClick={() => onOpen("edit")}>
                {words.register}
              </Button>
            )}
          </div>
        </SettingsRow>
        {configured && (
          <dl
            data-testid={`${name}-summary`}
            className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-2 px-4 py-3.5"
          >
            {facts.map(({ label, value, testId }) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd data-testid={testId} className="break-all">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </SettingsCard>
    </SettingsSection>
  );
}
