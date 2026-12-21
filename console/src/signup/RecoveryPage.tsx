import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Info } from "lucide-react";
import { BusyButton } from "../components/BusyButton";
import { isImeComposing } from "../lib/ime";
import { readStoredTheme } from "../lib/preferences";
import { PageShell } from "./PageShell";
import { initialLanguage, SIGNUP_LANGUAGE_KEY } from "./SignupPage";
import { SignupApi, SignupApiError, type CodeWay, type RecoveryChallenge } from "./api";
import { recoveryMessages, type SignupLanguage } from "./messages";

const INPUT_CLASS =
  "mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)] px-3 py-2 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none";
/** How often the page asks whether the linked client approved. */
const POLL_MS = 3000;

/** What the page shows: the form, the number to type in the client, the result, or the end. */
type Step =
  | { name: "form" }
  | { name: "waiting"; challenge: RecoveryChallenge }
  | { name: "done"; value: string; expiresAt: string | null }
  | { name: "expired" }
  | { name: "sent" }
  /** The sent code and the new password are asked for (ADR-0055). */
  | { name: "code"; way: CodeWay; askedAt: number; resendAfter: number; validMinutes: number }
  /** The login ID was sent, if anything matched; the page cannot say which. */
  | { name: "idSent"; way: CodeWay }
  | { name: "changed" };

export type RecoveryKind = "password" | "loginId";

/** Where each recovery page lives (ADR-0044 decision 1). */
export const RECOVERY_PATHS: Record<string, RecoveryKind> = {
  "/recovery/password": "password",
  "/recovery/login-id": "loginId",
};

/**
 * Help with a forgotten password or login ID. When the server offers the linked client's number
 * match (`recoveryChannels` has `app`, ADR-0049) the page asks for it, and when it offers mail
 * (`email`, ADR-0055) or text messages (`sms`, ADR-0056) the code or the ID goes to the address or
 * number on file; the request to an administrator is offered on every installation, beside them
 * (ADR-0044 decision 6, ADR-0053). The page never learns whether an account exists: the number
 * match answers with a number, a wrong one only ever ends as "expired", the sending step always
 * reads "accepted" and the administrator request always reads "received".
 */
export function RecoveryPage({
  kind,
  language: initial,
  client,
}: {
  kind: RecoveryKind;
  language?: SignupLanguage;
  client?: SignupApi;
}) {
  const [language, setLanguage] = useState<SignupLanguage>(initial ?? initialLanguage());
  const t = recoveryMessages(language);
  const api = useMemo(() => client ?? new SignupApi(), [client]);
  const [offersApp, setOffersApp] = useState(false);
  /** The way to send a code, when the server offers one. */
  const [codeWay, setCodeWay] = useState<CodeWay | null>(null);
  const [step, setStep] = useState<Step>({ name: "form" });
  const [loginId, setLoginId] = useState("");
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const polling = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", readStoredTheme() === "dark");
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t.title[kind];
  }, [language, kind, t.title]);
  useEffect(() => {
    let live = true;
    api
      .getSettings()
      .then((settings) => {
        if (!live) return;
        const channels = settings.recoveryChannels ?? [];
        setOffersApp(channels.includes("app"));
        setCodeWay(channels.includes("email") ? "email" : channels.includes("sms") ? "sms" : null);
      })
      .catch(() => {
        // Without the settings the page shows the administrator route only.
      });
    return () => {
      live = false;
    };
  }, [api]);

  // While the number is shown: count down, and ask every few seconds whether it was approved.
  const waitingFor = step.name === "waiting" ? step.challenge : null;
  useEffect(() => {
    if (!waitingFor) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(() => {
      if (polling.current) return;
      polling.current = true;
      const ask =
        kind === "password"
          ? api.confirmPasswordRecovery(waitingFor).then((r) => ({
              value: r.temporaryPassword,
              expiresAt: r.expiresAt as string | null,
            }))
          : api.confirmLoginIdRecovery(waitingFor).then((r) => ({
              value: r.loginId,
              expiresAt: null as string | null,
            }));
      ask
        .then((done) => setStep({ name: "done", ...done }))
        .catch((e: unknown) => {
          if (e instanceof SignupApiError && e.code === "two_factor_expired") {
            setStep({ name: "expired" });
          } else if (e instanceof SignupApiError && e.code === "two_factor_disabled") {
            setStep({ name: "form" });
            setOffersApp(false);
          }
          // "Waiting" and network trouble keep asking.
        })
        .finally(() => {
          polling.current = false;
        });
    }, POLL_MS);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [waitingFor, api, kind]);

  // While a code is asked for: count down to when a new one may be asked for.
  const codeStepActive = step.name === "code";
  useEffect(() => {
    if (!codeStepActive) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [codeStepActive]);

  function chooseLanguage(next: SignupLanguage) {
    setLanguage(next);
    try {
      window.localStorage.setItem(SIGNUP_LANGUAGE_KEY, next);
    } catch {
      // Not remembered; the choice still holds for this visit.
    }
  }

  const filled =
    kind === "password"
      ? loginId.trim() !== "" && name.trim() !== ""
      : name.trim() !== "";

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    if (!filled) {
      setError(t.app.required);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { challenge } =
        kind === "password"
          ? await api.recoverPassword(loginId, name)
          : await api.recoverLoginId(name, department);
      setNow(Date.now());
      setStep({ name: "waiting", challenge });
    } catch (err) {
      if (err instanceof SignupApiError) {
        const base = t.app.errors[err.code] ?? t.app.fallbackError;
        setError(
          err.status === 429 && err.retryAfterSeconds
            ? `${base} ${t.app.retryAfter(err.retryAfterSeconds)}`
            : base
        );
        if (err.code === "two_factor_disabled") setOffersApp(false);
      } else {
        setError(t.app.fallbackError);
      }
    } finally {
      setBusy(false);
    }
  }

  /** The words for a refusal of the sending step: its own table first, then the shared one. */
  function codeError(way: CodeWay, err: unknown): string {
    if (!(err instanceof SignupApiError)) return t.app.fallbackError;
    const words = t[way].errors;
    const byField = err.field ? words[`${err.code}:${err.field}`] : undefined;
    const base = byField ?? words[err.code] ?? t.app.errors[err.code] ?? t.app.fallbackError;
    return err.status === 429 && err.retryAfterSeconds
      ? `${base} ${t.app.retryAfter(err.retryAfterSeconds)}`
      : base;
  }

  async function submitCode(way: CodeWay) {
    if (busy) return;
    if (!filled) {
      setError(t.app.required);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (kind === "password") {
        const accepted = await api.requestPasswordCode(way, loginId, name);
        setNow(Date.now());
        setCode("");
        setNewPassword("");
        setRepeatPassword("");
        setStep({
          name: "code",
          way,
          askedAt: Date.now(),
          resendAfter: accepted.resendAfterSeconds,
          validMinutes: accepted.codeValidMinutes ?? 10,
        });
      } else {
        await api.requestLoginId(way, name, department);
        setStep({ name: "idSent", way });
      }
    } catch (err) {
      setError(codeError(way, err));
      if (
        err instanceof SignupApiError &&
        (err.code === "recovery_mail_unavailable" || err.code === "recovery_sms_unavailable")
      ) {
        setCodeWay(null);
      }
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(way: CodeWay) {
    if (busy) return;
    if (code.trim() === "" || newPassword === "" || repeatPassword === "") {
      setError(t.app.required);
      return;
    }
    if (newPassword !== repeatPassword) {
      setError(t[way].mismatch);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.confirmPasswordCode(way, loginId, code.trim(), newPassword);
      setNewPassword("");
      setRepeatPassword("");
      setCode("");
      setStep({ name: "changed" });
    } catch (err) {
      setError(codeError(way, err));
    } finally {
      setBusy(false);
    }
  }

  async function askAdmin() {
    if (busy) return;
    if (!filled) {
      setError(t.app.required);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (kind === "password") await api.requestAdminPassword(loginId, name);
      else await api.requestAdminLoginId(name, department);
      setStep({ name: "sent" });
    } catch (err) {
      if (err instanceof SignupApiError) {
        const base = t.app.errors[err.code] ?? t.app.fallbackError;
        setError(
          err.status === 429 && err.retryAfterSeconds
            ? `${base} ${t.app.retryAfter(err.retryAfterSeconds)}`
            : base
        );
      } else {
        setError(t.app.fallbackError);
      }
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    setStep({ name: "form" });
    setError(null);
    setCode("");
    setNewPassword("");
    setRepeatPassword("");
  }

  function field(
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    autoComplete = "off",
    options: { type?: string; inputMode?: "numeric"; maxLength?: number } = {}
  ) {
    return (
      <div>
        <label htmlFor={id} className="block text-[12px] font-semibold text-[var(--text-primary)]">
          {label}
        </label>
        <input
          id={id}
          type={options.type ?? "text"}
          inputMode={options.inputMode}
          maxLength={options.maxLength}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => {
            set(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && isImeComposing(e)) e.preventDefault();
          }}
          className={INPUT_CLASS}
        />
      </div>
    );
  }

  const resendLeft =
    step.name === "code"
      ? Math.max(0, Math.ceil((step.askedAt + step.resendAfter * 1000 - now) / 1000))
      : 0;
  const secondsLeft =
    step.name === "waiting"
      ? Math.max(0, Math.ceil((Date.parse(step.challenge.expiresAt) - now) / 1000))
      : 0;

  // A way the person can finish alone, beside the administrator.
  const offersSelf = offersApp || codeWay !== null;
  // Alone, the administrator note is the page's answer. Beside another way it is shown only where
  // that way has no request button: while the number waits and after it expired (ADR-0049).
  const showsAdminNote = offersSelf
    ? step.name === "waiting" || step.name === "expired"
    : !["done", "sent", "idSent", "changed"].includes(step.name);

  return (
    <PageShell
      title={t.title[kind]}
      subtitle={offersSelf ? t.subtitleSelf : t.subtitle}
      language={language}
      languageLabel={t.language}
      onLanguage={chooseLanguage}
    >
      {step.name === "form" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            // The first way the server offers; the administrator when it offers none.
            void (offersApp ? submit() : codeWay ? submitCode(codeWay) : askAdmin());
          }}
          className="mb-6 space-y-3"
          noValidate
        >
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
            {offersApp ? t.app.heading : codeWay ? t[codeWay].heading : t.admin.heading}
          </h2>
          <p className="text-[13px] text-[var(--text-secondary)]">
            {offersApp ? t.app.intro[kind] : codeWay ? t[codeWay].intro[kind] : t.admin.intro[kind]}
          </p>
          {kind === "password" && field("recovery-login-id", t.app.loginId, loginId, setLoginId, "username")}
          {field("recovery-name", t.app.name, name, setName, "name")}
          {kind === "loginId" && field("recovery-department", t.app.department, department, setDepartment)}
          {error && (
            <p
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[var(--status-danger)] bg-[var(--status-danger-soft)] px-3 py-2 text-[12px] text-[var(--status-danger)]"
            >
              {error}
            </p>
          )}
          {offersApp && (
            <BusyButton
              type="submit"
              busy={busy}
              busyText={t.app.submitting}
              disabled={busy || !filled}
              className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
            >
              {t.app.submit}
            </BusyButton>
          )}
          {codeWay && (
            <>
              {offersApp && (
                <p className="pt-1 text-[12px] text-[var(--text-muted)]">{t[codeWay].intro[kind]}</p>
              )}
              <BusyButton
                type={offersApp ? "button" : "submit"}
                busy={busy}
                busyText={t[codeWay].submitting}
                disabled={busy || !filled}
                onClick={offersApp ? () => void submitCode(codeWay) : undefined}
                className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
              >
                {t[codeWay].submit[kind]}
              </BusyButton>
            </>
          )}
          {offersSelf && (
            <p className="pt-1 text-[12px] text-[var(--text-muted)]">{t.admin.intro[kind]}</p>
          )}
          <BusyButton
            type={offersSelf ? "button" : "submit"}
            busy={busy}
            busyText={t.admin.submitting}
            disabled={busy || !filled}
            onClick={offersSelf ? () => void askAdmin() : undefined}
            className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
          >
            {t.admin.submit}
          </BusyButton>
        </form>
      )}

      {step.name === "sent" && (
        <section className="mb-6 space-y-3" role="status">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t.admin.sentHeading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t.admin.sentBody[kind]}</p>
          <p className="text-[12px] text-[var(--text-muted)]">{t.admin.sentNote}</p>
        </section>
      )}

      {step.name === "waiting" && (
        <section className="mb-6 space-y-3" aria-live="polite">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t.app.waitingHeading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t.app.waitingBody}</p>
          <p
            data-testid="recovery-code"
            className="select-all text-center font-mono text-[40px] font-bold tracking-[0.3em] text-[var(--text-primary)]"
          >
            {step.challenge.code}
          </p>
          <p className="text-center text-[12px] text-[var(--text-muted)]">{t.app.remaining(secondsLeft)}</p>
          <p className="text-[12px] text-[var(--text-muted)]">{t.app.refuseNote}</p>
        </section>
      )}

      {step.name === "done" && (
        <section className="mb-6 space-y-3" role="status">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t.app.doneHeading[kind]}</h2>
          <p
            data-testid="recovery-result"
            className="select-all break-all rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-sheet)] px-3 py-2 text-center font-mono text-[16px] font-semibold text-[var(--text-primary)]"
          >
            {step.value}
          </p>
          <p className="text-[13px] text-[var(--text-secondary)]">{t.app.doneBody[kind]}</p>
          <p className="text-[12px] text-[var(--status-danger)]">{t.app.once}</p>
        </section>
      )}

      {step.name === "code" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void changePassword(step.way);
          }} className="mb-6 space-y-3" noValidate>
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t[step.way].codeHeading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t[step.way].codeBody(step.validMinutes)}</p>
          {field("recovery-code-input", t[step.way].code, code, (v) => setCode(v.replace(/\D/g, "")), "one-time-code", {
            inputMode: "numeric",
            maxLength: 6,
          })}
          {field("recovery-new-password", t[step.way].newPassword, newPassword, setNewPassword, "new-password", {
            type: "password",
          })}
          {field(
            "recovery-repeat-password",
            t[step.way].confirmPassword,
            repeatPassword,
            setRepeatPassword,
            "new-password",
            { type: "password" }
          )}
          {error && (
            <p
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[var(--status-danger)] bg-[var(--status-danger-soft)] px-3 py-2 text-[12px] text-[var(--status-danger)]"
            >
              {error}
            </p>
          )}
          <BusyButton
            type="submit"
            busy={busy}
            busyText={t[step.way].changing}
            disabled={busy || code.length !== 6 || newPassword === "" || repeatPassword === ""}
            className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
          >
            {t[step.way].change}
          </BusyButton>
          <button
            type="button"
            disabled={busy || resendLeft > 0}
            onClick={() => void submitCode(step.way)}
            className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
          >
            {resendLeft > 0 ? t[step.way].resendIn(resendLeft) : t[step.way].resend}
          </button>
          <p className="pt-1 text-[12px] text-[var(--text-muted)]">{t[step.way].adminInstead}</p>
          <BusyButton
            type="button"
            busy={busy}
            busyText={t.admin.submitting}
            disabled={busy}
            onClick={() => void askAdmin()}
            className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
          >
            {t.admin.submit}
          </BusyButton>
        </form>
      )}

      {step.name === "idSent" && (
        <section className="mb-6 space-y-3" role="status">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t[step.way].idSentHeading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t[step.way].idSentBody}</p>
          {error && (
            <p
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[var(--status-danger)] bg-[var(--status-danger-soft)] px-3 py-2 text-[12px] text-[var(--status-danger)]"
            >
              {error}
            </p>
          )}
          <p className="pt-1 text-[12px] text-[var(--text-muted)]">{t[step.way].adminInstead}</p>
          <BusyButton
            type="button"
            busy={busy}
            busyText={t.admin.submitting}
            disabled={busy}
            onClick={() => void askAdmin()}
            className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
          >
            {t.admin.submit}
          </BusyButton>
        </section>
      )}

      {step.name === "changed" && (
        <section className="mb-6 space-y-3" role="status">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t.changed.heading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t.changed.body}</p>
        </section>
      )}

      {step.name === "expired" && (
        <section className="mb-6 space-y-3" role="status">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t.app.expiredHeading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t.app.expiredBody}</p>
          <button
            type="button"
            onClick={restart}
            className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold"
          >
            {t.app.again}
          </button>
        </section>
      )}

      {showsAdminNote && (
        <div role="status" className="flex items-start gap-3">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <div>
            <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
              {offersSelf ? t.alsoHeading : t.heading}
            </h2>
            <p className="mt-1.5 text-[13px] text-[var(--text-secondary)]">{t.body[kind]}</p>
          </div>
        </div>
      )}
      <p className="mt-5 text-center text-[12px]">
        <a
          href="/console/"
          className="font-semibold text-[var(--text-primary)] underline underline-offset-2"
        >
          {t.toLogin}
        </a>
      </p>
    </PageShell>
  );
}
