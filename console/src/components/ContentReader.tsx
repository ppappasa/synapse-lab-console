import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, FileText, Package, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
  AdminApiClient,
  SkillDetailResponse,
  SkillFilesResponse,
  SkillVersionDto,
} from "../lib/api-client";
import { ApiClientError } from "../lib/api-client";
import { describeFailure, type Failure } from "../lib/admin-errors";
import { formatDate } from "../lib/datetime";
import { getMessages, type ConsoleLanguage } from "../lib/i18n";
import { MarkdownBody, parseMarkdown, stripFrontMatter } from "../lib/markdown";
import { EmptyNote } from "./ContentBrowser";
import { FilterMenu } from "./FilterMenu";
import { SegmentedControl } from "./SegmentedControl";

type FileEntry = SkillFilesResponse["skills"][number]["files"][number];
type Tab = "body" | "files" | "versions";

/** The newest approved version, the one new installs get. */
function currentVersion(detail: SkillDetailResponse): SkillVersionDto | null {
  return detail.versions
    .filter((v) => v.status === "ACTIVE")
    .reduce<SkillVersionDto | null>(
      (best, v) => (!best || (v.versionNumber ?? 0) > (best.versionNumber ?? 0) ? v : best),
      null
    );
}

/** One file's text, loaded when first shown. Every load leaves a viewing record on the server. */
function useFileText(
  api: AdminApiClient,
  skillId: string,
  versionId: string | null,
  path: string | null,
  onError: (e: unknown) => void
) {
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const asked = useRef(new Set<string>());
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    if (!versionId || !path || asked.current.has(path)) return;
    asked.current.add(path);
    setFailed(null);
    api.getContentSkillFile(skillId, versionId, path).then(
      (text) => setTexts((known) => ({ ...known, [path]: text })),
      (e: unknown) => {
        // Choosing the file again asks again.
        asked.current.delete(path);
        setFailed(path);
        report.current(e);
      }
    );
  }, [api, skillId, versionId, path]);
  return {
    text: path === null ? null : (texts[path] ?? null),
    failed: path !== null && failed === path,
  };
}

/** Reads one approved skill: its text, its files and its versions (ADR-0061, ADR-0062). */
export function ContentReader({
  api,
  lang = "ko",
  skillId,
  onBack,
  backLabel,
  onError,
}: {
  api: AdminApiClient;
  lang?: ConsoleLanguage;
  skillId: string;
  onBack: () => void;
  /** Where `onBack` leads, when that is not the list of skills. */
  backLabel?: string;
  onError: (failure: Failure) => void;
}) {
  const t = getMessages(lang);
  const id = useId();
  const [detail, setDetail] = useState<SkillDetailResponse | null>(null);
  const [files, setFiles] = useState<SkillFilesResponse | null>(null);
  const [gone, setGone] = useState<"missing" | "blocked" | "failed" | null>(null);
  const [tab, setTab] = useState<Tab>("body");
  const [raw, setRaw] = useState(false);
  const [bundled, setBundled] = useState(0);
  const [filePath, setFilePath] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  const failRef = useRef<(e: unknown) => void>(() => undefined);
  failRef.current = (e) => {
    const code = e instanceof ApiClientError ? e.body.code : null;
    // Losing the right to read closes the page instead of leaving old text on it.
    if (code === "version_blocked") setGone("blocked");
    else if (code === "not_found" || code === "skill_disabled" || code === "skill_access_denied") {
      setGone("missing");
    } else onError(describeFailure(e, t.browse.readFailed, lang));
  };

  useEffect(() => {
    let active = true;
    (async () => {
      const found = await api.getContentSkill(skillId);
      if (!active) return;
      setDetail(found);
      const version = currentVersion(found);
      if (!version) {
        setGone("blocked");
        return;
      }
      const listed = await api.getContentSkillFiles(skillId, version.id);
      if (active) setFiles(listed);
    })().catch((e: unknown) => {
      if (!active) return;
      setGone("failed");
      failRef.current(e);
    });
    return () => {
      active = false;
    };
  }, [api, skillId]);

  useEffect(() => {
    if (detail) titleRef.current?.focus({ preventScroll: true });
  }, [detail]);

  const version = detail ? currentVersion(detail) : null;
  const skills = files?.skills ?? [];
  const chosen = skills[bundled];
  const bodyFile = chosen?.files.find((f) => f.path.endsWith("/SKILL.md")) ?? null;
  const allFiles = useMemo(() => skills.flatMap((s) => s.files), [files]);
  const scripts = allFiles.filter((f) => f.executable).length;
  const shownFile = allFiles.find((f) => f.path === filePath) ?? null;

  const body = useFileText(
    api,
    skillId,
    version?.id ?? null,
    tab === "body" ? (bodyFile?.path ?? null) : null,
    (e) => failRef.current(e)
  );
  const file = useFileText(
    api,
    skillId,
    version?.id ?? null,
    tab === "files" ? (shownFile?.path ?? null) : null,
    (e) => failRef.current(e)
  );
  const document = useMemo(
    () => (body.text === null ? null : parseMarkdown(stripFrontMatter(body.text), id)),
    [body.text, id]
  );

  const tabs: { id: Tab; label: string }[] = [
    { id: "body", label: t.browse.tabBody },
    { id: "files", label: t.browse.tabFiles(allFiles.length) },
    { id: "versions", label: t.browse.tabVersions },
  ];

  function onTabKey(e: KeyboardEvent) {
    const at = tabs.findIndex((x) => x.id === tab);
    const to =
      e.key === "ArrowRight"
        ? (at + 1) % tabs.length
        : e.key === "ArrowLeft"
          ? (at + tabs.length - 1) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : -1;
    if (to < 0) return;
    e.preventDefault();
    const next = tabs[to]!.id;
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  const description = (version?.manifest as { description?: unknown } | null)?.description;
  const groups = detail?.visibility === "groups" ? (detail.allowedGroups ?? []) : [];
  const scope =
    detail?.visibility === "groups" ? groups.map((g) => g.name).join(", ") : t.browse.scopeOrg;

  return (
    <div className="min-h-0 flex-1 overflow-auto [scroll-padding-top:20px]">
      <div className="mx-auto max-w-[1080px] px-10 pb-24 pt-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] py-1 pr-2 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline hover:underline-offset-[3px]"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          {backLabel ?? t.browse.title}
        </button>

        {gone ? (
          <EmptyNote
            title={
              gone === "blocked"
                ? t.browse.blockedTitle
                : gone === "missing"
                  ? t.browse.goneTitle
                  : t.browse.failedTitle
            }
            body={
              gone === "blocked"
                ? t.browse.blockedBody
                : gone === "missing"
                  ? t.browse.goneBody
                  : t.browse.failedBody
            }
            action={{ label: backLabel ?? t.browse.backToList, run: onBack }}
          />
        ) : !detail || !version ? (
          <p role="status" className="py-16 text-center text-[14px] text-[var(--text-secondary)]">
            {t.browse.loading}
          </p>
        ) : (
          <>
            <header className="mb-6 mt-5 flex items-start gap-[18px]">
              <span className="grid h-[60px] w-[60px] shrink-0 place-items-center rounded-[15px] bg-[var(--nav-selected)] text-[var(--text-primary)]">
                <Package className="h-7 w-7" strokeWidth={2} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1
                  ref={titleRef}
                  tabIndex={-1}
                  className="text-[28px] font-bold leading-[1.25] tracking-[-0.02em] text-[var(--text-primary)] [overflow-wrap:anywhere] focus:outline-none"
                >
                  {detail.name}
                </h1>
                {typeof description === "string" && description && (
                  <p className="mt-1.5 max-w-[680px] text-[15.5px] leading-[1.6] text-[var(--text-secondary)] [overflow-wrap:anywhere]">
                    {description}
                  </p>
                )}
                {scripts > 0 && (
                  <Badge variant="outline" className="mt-3">
                    <Terminal className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                    {t.browse.scripts(scripts)}
                  </Badge>
                )}
              </div>
            </header>

            <div
              role="tablist"
              aria-label={t.browse.tabsLabel}
              onKeyDown={onTabKey}
              className="flex gap-6 border-b border-[var(--border-default)]"
            >
              {tabs.map((x) => (
                <button
                  key={x.id}
                  ref={(el) => {
                    tabRefs.current[x.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${x.id}`}
                  aria-selected={tab === x.id}
                  aria-controls={`${id}-panel`}
                  tabIndex={tab === x.id ? 0 : -1}
                  onClick={() => setTab(x.id)}
                  className={`-mb-px border-b-2 py-2.5 text-[14px] ${
                    tab === x.id
                      ? "border-[var(--text-primary)] font-semibold text-[var(--text-primary)]"
                      : "border-transparent font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {x.label}
                </button>
              ))}
            </div>

            <div
              role="tabpanel"
              id={`${id}-panel`}
              aria-labelledby={`${id}-tab-${tab}`}
              className="mt-6"
            >
              {tab === "body" && (
                <div className="content-reader-grid">
                  <div className="min-w-0">
                    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-[13px] text-[var(--text-muted)]">{t.browse.viewRecorded}</p>
                      <div className="flex items-center gap-2">
                        {skills.length > 1 && (
                          <FilterMenu
                            menuLabel={t.browse.bundledLabel}
                            value={String(bundled)}
                            onChange={(v) => setBundled(Number(v))}
                            emphasizeChange={false}
                            align="right"
                            options={skills.map((s, i) => ({ value: String(i), label: s.name }))}
                          />
                        )}
                        <SegmentedControl
                          label={t.browse.viewMode}
                          value={raw ? "raw" : "read"}
                          onChange={(v) => setRaw(v === "raw")}
                          segmentWidth="w-[58px]"
                          options={[
                            { value: "read", label: t.browse.modeRead },
                            { value: "raw", label: t.browse.modeRaw },
                          ]}
                        />
                      </div>
                    </div>
                    {files && !bodyFile ? (
                      <p className="text-[14px] text-[var(--text-secondary)]">{t.browse.noBody}</p>
                    ) : body.failed ? (
                      <p className="text-[14px] text-[var(--text-secondary)]">
                        {t.browse.fileFailed}
                      </p>
                    ) : body.text === null || !document ? (
                      <p role="status" className="text-[14px] text-[var(--text-secondary)]">
                        {t.browse.loading}
                      </p>
                    ) : raw ? (
                      <CodeText text={body.text} label={bodyFile!.path} />
                    ) : (
                      <MarkdownBody document={document} />
                    )}
                  </div>
                  <aside className="min-w-0">
                    <section>
                      <h2 className="mb-2.5 text-[13px] font-semibold text-[var(--text-primary)]">
                        {t.browse.info}
                      </h2>
                      <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 text-[13px] [&_dt]:text-[var(--text-muted)]">
                        <dt>{t.browse.owner}</dt>
                        <dd>{detail.owner.name || detail.owner.loginId}</dd>
                        <dt>{t.browse.versionLabel}</dt>
                        <dd className="tabular-nums">{version.versionNumber ?? "-"}</dd>
                        <dt>{t.browse.published}</dt>
                        <dd className="tabular-nums">{formatDate(version.createdAt)}</dd>
                        <dt>{t.browse.scope}</dt>
                        <dd className="[overflow-wrap:anywhere]">{scope || "-"}</dd>
                        <dt>{t.browse.last30Days}</dt>
                        <dd className="tabular-nums">
                          {t.browse.recentUsers(detail.stats.recentInstallerCount)}
                        </dd>
                      </dl>
                    </section>
                    {!raw && document && document.headings.length > 1 && (
                      <nav aria-label={t.browse.toc} className="sticky top-6 mt-8">
                        <h2 className="mb-1.5 text-[13px] font-semibold text-[var(--text-primary)]">
                          {t.browse.toc}
                        </h2>
                        <ul className="text-[13.5px]">
                          {document.headings
                            .filter((h) => h.depth <= 3)
                            .map((h) => (
                              <li key={h.id} style={{ paddingLeft: `${(h.depth - 1) * 12}px` }}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const target = window.document.getElementById(h.id);
                                    target?.scrollIntoView?.({ block: "start" });
                                    target?.focus({ preventScroll: true });
                                  }}
                                  className="block w-full py-1 text-left text-[var(--text-secondary)] [overflow-wrap:anywhere] hover:text-[var(--text-primary)] hover:underline hover:underline-offset-[3px]"
                                >
                                  {h.text}
                                </button>
                              </li>
                            ))}
                        </ul>
                      </nav>
                    )}
                  </aside>
                </div>
              )}

              {tab === "files" && (
                <div className="grid grid-cols-[260px_minmax(0,1fr)] gap-6">
                  <ul className="space-y-0.5">
                    {allFiles.map((entry) => (
                      <FileRow
                        key={entry.path}
                        file={entry}
                        lang={lang}
                        selected={entry.path === filePath}
                        onSelect={() => setFilePath(entry.path)}
                      />
                    ))}
                  </ul>
                  <div className="min-w-0">
                    {!shownFile ? (
                      <p className="text-[14px] text-[var(--text-secondary)]">
                        {t.browse.chooseFile}
                      </p>
                    ) : file.failed ? (
                      <p className="text-[14px] text-[var(--text-secondary)]">
                        {t.browse.fileFailed}
                      </p>
                    ) : file.text === null ? (
                      <p role="status" className="text-[14px] text-[var(--text-secondary)]">
                        {t.browse.loading}
                      </p>
                    ) : (
                      <CodeText text={file.text} label={shownFile.path} />
                    )}
                  </div>
                </div>
              )}

              {tab === "versions" && (
                <ol className="max-w-[680px]">
                  {[...detail.versions]
                    .filter((v) => v.status === "ACTIVE" || v.status === "BLOCKED")
                    .sort((a, b) => (b.versionNumber ?? 0) - (a.versionNumber ?? 0))
                    .map((v) => (
                      <li
                        key={v.id}
                        className="grid grid-cols-[84px_minmax(0,1fr)_auto] gap-4 border-b border-[var(--border-soft)] py-4 text-[14px]"
                      >
                        <span className="font-semibold tabular-nums">
                          {t.browse.version(v.versionNumber ?? 0)}
                        </span>
                        <span className="min-w-0">
                          <span className="block whitespace-pre-wrap [overflow-wrap:anywhere]">
                            {v.releaseNotes || t.browse.noNotes}
                          </span>
                          <span className="mt-1 block text-[13px] tabular-nums text-[var(--text-muted)]">
                            {[v.publisher?.name || v.publisher?.loginId, formatDate(v.createdAt)]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                        </span>
                        {v.status === "BLOCKED" ? (
                          <Badge variant="destructive" className="self-start">{t.browse.blockedChip}</Badge>
                        ) : v.id === version.id ? (
                          <Badge variant="outline" className="self-start">{t.browse.currentChip}</Badge>
                        ) : (
                          <span />
                        )}
                      </li>
                    ))}
                </ol>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function FileRow({
  file,
  lang,
  selected,
  onSelect,
}: {
  file: FileEntry;
  lang: ConsoleLanguage;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = getMessages(lang);
  const binary = file.classification !== "text";
  // `skills/` is the same for every file of every bundle.
  const name = file.path.replace(/^skills\//, "");
  const Icon = file.executable ? Terminal : FileText;
  return (
    <li>
      <button
        type="button"
        disabled={binary}
        aria-pressed={selected}
        onClick={onSelect}
        title={binary ? t.browse.binaryFile : name}
        className={`flex w-full items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-2 text-left text-[13px] disabled:cursor-not-allowed disabled:text-[var(--text-muted)] ${
          selected
            ? "bg-[var(--nav-selected)] font-semibold"
            : "enabled:hover:bg-[var(--surface-hover)]"
        }`}
      >
        <Icon className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
        <span className="min-w-0 truncate font-mono">{name}</span>
        {file.executable && (
          <Badge variant="outline" className="ml-auto">{t.browse.executable}</Badge>
        )}
        {binary && (
          <Badge variant="outline" className="ml-auto">{t.browse.binaryFile}</Badge>
        )}
      </button>
    </li>
  );
}

/** Text exactly as stored, on the dark code face. */
function CodeText({ text, label }: { text: string; label: string }) {
  return (
    <pre
      tabIndex={0}
      aria-label={label}
      className="overflow-auto whitespace-pre rounded-[10px] border border-[var(--monolith-border)] bg-[var(--monolith-bg)] px-[18px] py-4 font-mono text-[13px] leading-[1.7] text-[var(--monolith-text)]"
    >
      {text}
    </pre>
  );
}
