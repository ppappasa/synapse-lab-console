import { useEffect, useState } from "react";
import { TriangleAlertIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { AdminApiClient, AdminSystemStatusResponse } from "../lib/api-client";
import { describeFailure, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { SettingsCard } from "./SettingsList";

export interface ServerInfoSettingsProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
}

/**
 * The server's version, active master key and storage engine, read when the page opens. Nothing
 * here can be changed; the values come from the server as they are (issue #64).
 */
export function ServerInfoSettings({ api, lang = "ko", onError }: ServerInfoSettingsProps) {
  const t = getMessages(lang).settings;
  const [status, setStatus] = useState<AdminSystemStatusResponse | null>(null);

  useEffect(() => {
    let active = true;
    api.getSystemStatus().then(
      (res) => active && setStatus(res),
      (e) => active && onError(describeFailure(e, t.serverInfoLoadFailed, lang))
    );
    return () => {
      active = false;
    };
  }, [api, lang, onError, t.serverInfoLoadFailed]);

  if (status === null) return null;

  const rows = [
    { label: t.serverVersionLabel, help: t.serverVersionHelp, value: `v${status.serverVersion}` },
    { label: t.masterKeyLabel, help: t.masterKeyHelp, value: status.masterKeyKid },
    { label: t.storageLabel, help: t.storageHelp, value: status.dbEngine },
    {
      label: t.clientAddressLabel,
      help: t.clientAddressHelp,
      value:
        status.trustedProxies.length === 0
          ? t.clientAddressDirect
          : t.clientAddressProxies(status.trustedProxies.join(", ")),
    },
  ];

  return (
    <>
      <SettingsCard>
        <dl data-testid="server-info" className="divide-y">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <dt className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium">{row.label}</span>
                <span className="text-muted-foreground">{row.help}</span>
              </dt>
              <dd className="max-w-1/2 min-w-0 text-right font-mono break-words tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>
      </SettingsCard>
      {status.forwardedHeaderIgnored && (
        <Alert role="note" className="mt-4">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>{t.clientAddressIgnored}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
