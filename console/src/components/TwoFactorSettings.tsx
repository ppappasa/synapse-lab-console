import { useCallback, useEffect, useState } from "react";
import { ApiClientError, type AdminApiClient, type AdminTwoFactorSettingsDto } from "../lib/api-client";
import { describeFailure, errorMessage, type Failure } from "../lib/admin-errors";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { ActionConfirmModal } from "./ActionConfirmModal";
import { SegmentedControl } from "./SegmentedControl";
import { ToggleSwitch } from "./ToggleSwitch";

export interface TwoFactorSettingsProps {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  onError: (failure: Failure) => void;
  /** Opens `설정 > 연동`, where the connection of a method is set up. */
  onOpenIntegrations: () => void;
}

/** The methods the server knows; one this console does not know is not drawn. */
type Method = "app" | "email" | "sms";

/** The change waiting for a password, and for a reason when it needs one. */
type Asking = { target: "method"; method: Method } | { target: "device"; enabled: boolean };

function isMethod(value: string): value is Method {
  return value === "app" || value === "email" || value === "sms";
}

/**
 * `설정 > 인증`: the `기기` section (`기기 등록 필수`, ADR-0050 decision 9) above the one method that
 * proves who someone is (ADR-0055 decision 1). An installation uses one method at a time, picked
 * on a segmented control that is shown whether or not a device is required; there is no "off".
 * The connection of a method is set up in `설정 > 연동`: a method that cannot work cannot be
 * picked, and while the chosen one cannot work the server applies `app`, which the screen says.
 *
 * Both changes ask for the password, and for a reason when the method changes or the requirement
 * is switched off. The screen shows only what the server confirmed.
 */
export function TwoFactorSettings({
  api,
  lang = "ko",
  onError,
  onOpenIntegrations,
}: TwoFactorSettingsProps) {
  const t = getMessages(lang);
  const s = t.settings;
  const [settings, setSettings] = useState<AdminTwoFactorSettingsDto | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSettings(await api.getTwoFactorSettings());
    } catch (e) {
      onError(describeFailure(e, s.twoFactorLoadFailed, lang));
    }
  }, [api, lang, onError, s.twoFactorLoadFailed]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!settings) return null;

  const device = settings.device;
  const chosen = isMethod(settings.method) ? settings.method : "app";
  const applied = isMethod(settings.effectiveMethod) ? settings.effectiveMethod : "app";
  /** How many accounts a sent code would reach, for the method that sends one. */
  const coverage = (method: Method) => {
    const item = settings.methods.find((m) => m.method === method);
    return [item?.verifiedAccounts ?? 0, item?.eligibleAccounts ?? 0] as const;
  };
  const methods = settings.methods.flatMap((item) =>
    isMethod(item.method) ? [{ ...item, method: item.method }] : []
  );
  const current = methods.find((m) => m.method === chosen);
  // Why each of the other segments is off, said below the control: a disabled button cannot say it.
  const blocked = methods.filter((m) => m.method !== chosen && !m.available);
  const noteId = (method: Method) => `verification-method-note-${method}`;
  const stateOf = (method: Method, available: boolean) => {
    if (method === "app") return s.methodDevices(current?.registeredDevices ?? 0);
    const words =
      method === "email"
        ? { ready: s.methodEmailReady, broken: s.methodEmailBroken, missing: s.methodEmailMissing }
        : { ready: s.methodSmsReady, broken: s.methodSmsBroken, missing: s.methodSmsMissing };
    if (available) return words.ready(...coverage(method));
    return method === chosen ? words.broken : words.missing;
  };
  const integrationsLink = (
    <button
      type="button"
      onClick={onOpenIntegrations}
      className="text-[12px] underline underline-offset-2 hover:text-[var(--text-primary)]"
    >
      {s.methodOpenIntegrations}
    </button>
  );

  function ask(next: Asking) {
    if (saving) return;
    setModalError(null);
    setAsking(next);
  }

  async function confirm(payload: { reason: string; reauthPassword: string }) {
    if (!asking || !settings || saving) return;
    setSaving(true);
    setModalError(null);
    try {
      await api.reauth(payload.reauthPassword);
      setSettings(
        await api.updateTwoFactorSettings(
          settings.version,
          asking.target === "method"
            ? { method: asking.method, reason: payload.reason }
            : {
                deviceRequired: asking.enabled,
                reason: asking.enabled ? undefined : payload.reason,
              }
        )
      );
      setAsking(null);
    } catch (e) {
      // Someone else changed the settings, or the connection stopped working meanwhile.
      if (e instanceof ApiClientError && e.status === 409) {
        setAsking(null);
        onError(describeFailure(e, s.twoFactorSaveFailed, lang));
        await load();
      } else {
        setModalError(errorMessage(e, t.common.requestFailed, lang));
      }
    } finally {
      setSaving(false);
    }
  }

  function modalOf(next: Asking) {
    if (next.target === "device") {
      return next.enabled
        ? {
            title: s.deviceRequiredOnTitle,
            description: s.deviceRequiredOnDesc(device.unregisteredAccounts),
            confirm: s.deviceRequiredOnConfirm,
            destructive: false,
            requireReason: false,
          }
        : {
            title: s.deviceRequiredOffTitle,
            description: s.deviceRequiredOffDesc,
            confirm: s.deviceRequiredOffConfirm,
            destructive: true,
            requireReason: true,
          };
    }
    return {
      title: s.methodModalTitle(s.methodNames[next.method]),
      description:
        next.method === "app"
          ? s.methodModalOther
          : (next.method === "email" ? s.methodModalEmail : s.methodModalSms)(
              ...coverage(next.method)
            ),
      confirm: s.methodModalConfirm,
      destructive: false,
      requireReason: true,
    };
  }
  const modal = asking ? modalOf(asking) : null;

  return (
    <div data-testid="two-factor-settings" className="space-y-5">
      {!device.required && (
        <p
          role="note"
          data-testid="device-required-off-note"
          className="rounded-[var(--radius-sm)] border border-[var(--status-warn)] bg-[var(--status-warn-soft)] px-3 py-2 text-[12.5px] text-[var(--text-primary)]"
        >
          {s.deviceRequiredOffNote}
        </p>
      )}
      {chosen !== applied && (
        <p
          role="note"
          data-testid="method-fallback-note"
          className="rounded-[var(--radius-sm)] border border-[var(--status-warn)] bg-[var(--status-warn-soft)] px-3 py-2 text-[12.5px] text-[var(--text-primary)]"
        >
          {s.methodFallbackNote(s.methodNames[chosen], s.methodNames[applied])}
        </p>
      )}

      <section aria-labelledby="two-factor-device-section" className="space-y-2">
        <h3
          id="two-factor-device-section"
          className="text-[12px] font-semibold text-[var(--text-muted)]"
        >
          {s.twoFactorDeviceSection}
        </h3>
        <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)]">
          <div className="flex items-center justify-between gap-4 px-4 py-3.5 text-[13px]">
            <div className="min-w-0">
              <p id="two-factor-device-required" className="font-semibold text-[var(--text-primary)]">
                {s.deviceRequiredLabel}
              </p>
              <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                {s.deviceRequiredHelp(device.registeredAccounts, device.unregisteredAccounts)}
              </p>
            </div>
            <ToggleSwitch
              checked={device.required}
              labelledBy="two-factor-device-required"
              disabled={saving}
              onChange={(next) => ask({ target: "device", enabled: next })}
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="two-factor-method-section" className="space-y-2">
        <h3
          id="two-factor-method-section"
          className="text-[12px] font-semibold text-[var(--text-muted)]"
        >
          {s.twoFactorMethodSection}
        </h3>
        <p className="text-[12px] text-[var(--text-muted)]">{s.methodSectionHelp}</p>
        <div className="divide-y divide-[var(--border-soft)] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)] text-[13px]">
          {/* Name on the left, control on the right, as in the other settings rows. */}
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <p className="min-w-0 font-semibold text-[var(--text-primary)]">{s.methodPickerLabel}</p>
            <SegmentedControl
              value={chosen}
              label={s.twoFactorMethodSection}
              segmentWidth="w-[128px]"
              disabled={saving}
              options={methods.map((item) => ({
                value: item.method,
                label: s.methodNames[item.method],
                // The chosen one stays drawn as chosen even while it cannot work.
                disabled: item.method !== chosen && !item.available,
                describedBy: blocked.includes(item) ? noteId(item.method) : undefined,
              }))}
              onChange={(method) => {
                if (method !== chosen) ask({ target: "method", method });
              }}
            />
          </div>
          <div data-testid="method-current" className="px-4 py-3.5">
            <p className="text-[12px] text-[var(--text-muted)]">{s.methodHelp[chosen]}</p>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
              {stateOf(chosen, current?.available ?? false)}
            </p>
            {chosen !== "app" && <div className="mt-1">{integrationsLink}</div>}
          </div>
          {blocked.length > 0 && (
            <ul className="space-y-1 px-4 py-3.5 text-[12px] text-[var(--text-muted)]">
              {blocked.map((item) => (
                <li key={item.method} className="flex flex-wrap items-baseline gap-x-2">
                  <span id={noteId(item.method)}>
                    {s.methodNames[item.method]}: {stateOf(item.method, false)}
                  </span>
                  {item.method !== "app" && integrationsLink}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {asking && modal && (
        <ActionConfirmModal
          title={modal.title}
          description={modal.description}
          confirmLabel={modal.confirm}
          destructive={modal.destructive}
          requireReason={modal.requireReason}
          requireReauth
          submitting={saving}
          errorMessage={modalError}
          lang={lang}
          onCancel={() => setAsking(null)}
          onConfirm={confirm}
        />
      )}
    </div>
  );
}
