import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Info } from "lucide-react";
import { BusyButton } from "../components/BusyButton";
import { isImeComposing } from "../lib/ime";
import { readStoredTheme } from "../lib/preferences";
import { PageShell } from "./PageShell";
import { initialLanguage, SIGNUP_LANGUAGE_KEY } from "./SignupPage";
import { SignupApi, SignupApiError, type RecoveryChallenge } from "./api";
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
  /** The mailed code and the new password are asked for (ADR-0055). */
  | { name: "mailCode"; askedAt: number; resendAfter: number; validMinutes: number }
  /** The login ID was mailed, if anything matched; the page cannot say which. */
  | { name: "mailSent" }
  | { name: "mailChanged" };

export type RecoveryKind = "password" | "loginId";

/** Where each recovery page lives (ADR-0044 decision 1). */
export const RECOVERY_PATHS: Record<string, RecoveryKind> = {
  "/recovery/password": "password",
  "/recovery/login-id": "loginId",
};

/**
 * Help with a forgotten password or login ID. When the server offers the linked client's number
 * match (`recoveryChannels` has `app`, ADR-0049) the page asks for it, and when it offers mail
 * (`email`, ADR-0055) the code or the ID goes to the address on file; the request to an
 * administrator is offered on every installation, beside them (ADR-0044 decision 6, ADR-0053).
 * The page never learns whether an account exists: the number match answers with a number, a wrong
 * one only ever ends as "expired", the mail step always reads "accepted" and the administrator
 * request always reads "received".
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
  const [offersEmail, setOffersEmail] = useState(false);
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
        setOffersEmail(channels.includes("email"));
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
  const mailStepActive = step.name === "mailCode";
  useEffect(() => {
    if (!mailStepActive) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [mailStepActive]);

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

  /** The words for a refusal of the mail step: its own table first, then the shared one. */
  function mailError(err: unknown): string {
    if (!(err instanceof SignupApiError)) return t.app.fallbackError;
    const byField = err.field ? t.mail.errors[`${err.code}:${err.field}`] : undefined;
    const base = byField ?? t.mail.errors[err.code] ?? t.app.errors[err.code] ?? t.app.fallbackError;
    return err.status === 429 && err.retryAfterSeconds
      ? `${base} ${t.app.retryAfter(err.retryAfterSeconds)}`
      : base;
  }

  async function submitMail(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    if (!filled) {
      setError(t.app.required);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (kind === "password") {
        const accepted = await api.requestPasswordMail(loginId, name);
        setNow(Date.now());
        setCode("");
        setNewPassword("");
        setRepeatPassword("");
        setStep({
          name: "mailCode",
          askedAt: Date.now(),
          resendAfter: accepted.resendAfterSeconds,
          validMinutes: accepted.codeValidMinutes ?? 10,
        });
      } else {
        await api.requestLoginIdMail(name, department);
        setStep({ name: "mailSent" });
      }
    } catch (err) {
      setError(mailError(err));
      if (err instanceof SignupApiError && err.code === "recovery_mail_unavailable") {
        setOffersEmail(false);
      }
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    if (code.trim() === "" || newPassword === "" || repeatPassword === "") {
      setError(t.app.required);
      return;
    }
    if (newPassword !== repeatPassword) {
      setError(t.mail.mismatch);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.confirmPasswordMail(loginId, code.trim(), newPassword);
      setNewPassword("");
      setRepeatPassword("");
      setCode("");
      setStep({ name: "mailChanged" });
    } catch (err) {
      setError(mailError(err));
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
    step.name === "mailCode"
      ? Math.max(0, Math.ceil((step.askedAt + step.resendAfter * 1000 - now) / 1000))
      : 0;
  const secondsLeft =
    step.name === "waiting"
      ? Math.max(0, Math.ceil((Date.parse(step.challenge.expiresAt) - now) / 1000))
      : 0;

  // A way the person can finish alone, beside the administrator.
  const offersSelf = offersApp || offersEmail;
  // Alone, the administrator note is the page's answer. Beside another way it is shown only where
  // that way has no request button: while the number waits and after it expired (ADR-0049).
  const showsAdminNote = offersSelf
    ? step.name === "waiting" || step.name === "expired"
    : !["done", "sent", "mailSent", "mailChanged"].includes(step.name);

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
            void (offersApp ? submit() : offersEmail ? submitMail() : askAdmin());
          }}
          className="mb-6 space-y-3"
          noValidate
        >
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">
            {offersApp ? t.app.heading : offersEmail ? t.mail.heading : t.admin.heading}
          </h2>
          <p className="text-[13px] text-[var(--text-secondary)]">
            {offersApp ? t.app.intro[kind] : offersEmail ? t.mail.intro[kind] : t.admin.intro[kind]}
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
          {offersEmail && (
            <>
              {offersApp && (
                <p className="pt-1 text-[12px] text-[var(--text-muted)]">{t.mail.intro[kind]}</p>
              )}
              <BusyButton
                type={offersApp ? "button" : "submit"}
                busy={busy}
                busyText={t.mail.submitting}
                disabled={busy || !filled}
                onClick={offersApp ? () => void submitMail() : undefined}
                className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
              >
                {t.mail.submit[kind]}
              </BusyButton>
            </>
          )}
          {(offersApp || offersEmail) && (
            <p className="pt-1 text-[12px] text-[var(--text-muted)]">{t.admin.intro[kind]}</p>
          )}
          <BusyButton
            type={offersApp || offersEmail ? "button" : "submit"}
            busy={busy}
            busyText={t.admin.submitting}
            disabled={busy || !filled}
            onClick={offersApp || offersEmail ? () => void askAdmin() : undefined}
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

      {step.name === "mailCode" && (
        <form onSubmit={(e) => void changePassword(e)} className="mb-6 space-y-3" noValidate>
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t.mail.codeHeading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t.mail.codeBody(step.validMinutes)}</p>
          {field("recovery-code-input", t.mail.code, code, (v) => setCode(v.replace(/\D/g, "")), "one-time-code", {
            inputMode: "numeric",
            maxLength: 6,
          })}
          {field("recovery-new-password", t.mail.newPassword, newPassword, setNewPassword, "new-password", {
            type: "password",
          })}
          {field(
            "recovery-repeat-password",
            t.mail.confirmPassword,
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
            busyText={t.mail.changing}
            disabled={busy || code.length !== 6 || newPassword === "" || repeatPassword === ""}
            className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
          >
            {t.mail.change}
          </BusyButton>
          <button
            type="button"
            disabled={busy || resendLeft > 0}
            onClick={() => void submitMail()}
            className="btn-outline w-full rounded-[var(--radius-md)] px-4 py-2 text-[13px] font-semibold disabled:opacity-40"
          >
            {resendLeft > 0 ? t.mail.resendIn(resendLeft) : t.mail.resend}
          </button>
          <p className="pt-1 text-[12px] text-[var(--text-muted)]">{t.mail.adminInstead}</p>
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

      {step.name === "mailSent" && (
        <section className="mb-6 space-y-3" role="status">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t.mail.idSentHeading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t.mail.idSentBody}</p>
          {error && (
            <p
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[var(--status-danger)] bg-[var(--status-danger-soft)] px-3 py-2 text-[12px] text-[var(--status-danger)]"
            >
              {error}
            </p>
          )}
          <p className="pt-1 text-[12px] text-[var(--text-muted)]">{t.mail.adminInstead}</p>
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

      {step.name === "mailChanged" && (
        <section className="mb-6 space-y-3" role="status">
          <h2 className="text-[14px] font-bold text-[var(--text-primary)]">{t.mail.changedHeading}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{t.mail.changedBody}</p>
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
