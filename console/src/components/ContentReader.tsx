import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronLeft, FileText, Package, Terminal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockHeader,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { fileLanguage } from "../lib/code-language";
import { CodeCopyButton } from "./CodeCopyButton";
import { CodeText } from "./CodeText";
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

  const description = (version?.manifest as { description?: unknown } | null)?.description;
  const groups = detail?.visibility === "groups" ? (detail.allowedGroups ?? []) : [];
  const scope =
    detail?.visibility === "groups" ? groups.map((g) => g.name).join(", ") : t.browse.scopeOrg;

  return (
    <div className="min-h-0 flex-1 overflow-auto [scroll-padding-top:20px]">
      <div className="mx-auto max-w-[1080px] px-10 pb-24 pt-6">
        <Button
          variant="outline"
          size="sm"
          onClick={onBack}
          className="-ml-2.5 text-muted-foreground"
        >
          <ChevronLeft data-icon="inline-start" aria-hidden="true" />
          {backLabel ?? t.browse.title}
        </Button>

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
          <PageSkeleton label={t.browse.loading} />
        ) : (
          <>
            <header className="mb-6 mt-5 flex items-start gap-4">
              <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-muted">
                <Package className="size-7" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1
                  ref={titleRef}
                  tabIndex={-1}
                  className="text-3xl leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] focus:outline-none"
                >
                  {detail.name}
                </h1>
                {typeof description === "string" && description && (
                  <p className="mt-1.5 max-w-[680px] text-base text-muted-foreground [overflow-wrap:anywhere]">
                    {description}
                  </p>
                )}
                {scripts > 0 && (
                  <Badge variant="outline" className="mt-3">
                    <Terminal aria-hidden="true" />
                    {t.browse.scripts(scripts)}
                  </Badge>
                )}
              </div>
            </header>

            <Tabs value={tab} onValueChange={(next) => setTab(next as Tab)} className="gap-6">
              <TabsList
                variant="line"
                activateOnFocus
                aria-label={t.browse.tabsLabel}
                className="w-full justify-start gap-4 border-b px-0 group-data-horizontal/tabs:h-10"
              >
                {tabs.map((x) => (
                  <TabsTrigger key={x.id} value={x.id} className="flex-none">
                    {x.label}
                  </TabsTrigger>
                ))}
              </TabsList>

              <TabsContent value="body">
                <div className="content-reader-grid">
                  <div className="min-w-0">
                    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm text-muted-foreground">{t.browse.viewRecorded}</p>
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
                      <p className="text-muted-foreground">{t.browse.noBody}</p>
                    ) : body.failed ? (
                      <p className="text-muted-foreground">
                        {t.browse.fileFailed}
                      </p>
                    ) : body.text === null || !document ? (
                      <TextSkeleton label={t.browse.loading} />
                    ) : raw ? (
                      <FileBlock text={body.text} label={bodyFile!.path} lang={lang} />
                    ) : (
                      <MarkdownBody document={document} lang={lang} />
                    )}
                  </div>
                  <aside className="min-w-0">
                    <section>
                      <h2 className="mb-2.5 font-medium">
                        {t.browse.info}
                      </h2>
                      <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 [&_dt]:text-muted-foreground">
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
                        <h2 className="mb-1.5 font-medium">
                          {t.browse.toc}
                        </h2>
                        <ul>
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
                                  className="block w-full py-1 text-left text-muted-foreground transition-colors [overflow-wrap:anywhere] hover:text-foreground"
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
              </TabsContent>

              <TabsContent value="files">
                <div className="grid grid-cols-[260px_minmax(0,1fr)] gap-6">
                  <ul className="flex flex-col gap-0.5">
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
                      <p className="text-muted-foreground">
                        {t.browse.chooseFile}
                      </p>
                    ) : file.failed ? (
                      <p className="text-muted-foreground">
                        {t.browse.fileFailed}
                      </p>
                    ) : file.text === null ? (
                      <TextSkeleton label={t.browse.loading} />
                    ) : (
                      <FileBlock text={file.text} label={shownFile.path} lang={lang} />
                    )}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="versions">
                <ol className="max-w-[680px]">
                  {[...detail.versions]
                    .filter((v) => v.status === "ACTIVE" || v.status === "BLOCKED")
                    .sort((a, b) => (b.versionNumber ?? 0) - (a.versionNumber ?? 0))
                    .map((v) => (
                      <li
                        key={v.id}
                        className="grid grid-cols-[84px_minmax(0,1fr)_auto] gap-4 border-b py-4"
                      >
                        <span className="font-medium tabular-nums">
                          {t.browse.version(v.versionNumber ?? 0)}
                        </span>
                        <span className="min-w-0">
                          <span className="block whitespace-pre-wrap [overflow-wrap:anywhere]">
                            {v.releaseNotes || t.browse.noNotes}
                          </span>
                          <span className="mt-1 block text-muted-foreground tabular-nums">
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
              </TabsContent>
            </Tabs>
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
      <Button
        variant={selected ? "secondary" : "ghost"}
        disabled={binary}
        aria-pressed={selected}
        onClick={onSelect}
        title={name}
        className="w-full justify-start"
      >
        <Icon data-icon="inline-start" aria-hidden="true" />
        <span className="min-w-0 truncate font-mono font-normal">{name}</span>
        {(binary || file.executable) && (
          <Badge variant="outline" className="ml-auto">
            {binary ? t.browse.binaryFile : t.browse.executable}
          </Badge>
        )}
      </Button>
    </li>
  );
}

/** Lines of text on their way. Without a label it is part of a larger placeholder. */
function TextSkeleton({ label }: { label?: string }) {
  return (
    <div role={label && "status"} aria-label={label} className="flex flex-col gap-3">
      <Skeleton className="mb-2 h-6 w-2/5" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  );
}

/** The page before the skill is known: its heading, its tabs, its text and the facts beside it. */
function PageSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label}>
      <div className="mt-5 mb-6 flex items-start gap-4">
        <Skeleton className="size-14 shrink-0 rounded-xl" />
        <div className="flex flex-1 flex-col gap-3 pt-1">
          <Skeleton className="h-7 w-72" />
          <Skeleton className="h-4 w-48" />
        </div>
      </div>
      <div className="mb-6 flex h-10 items-center gap-8 border-b px-1.5">
        <Skeleton className="h-4 w-8" />
        <Skeleton className="h-4 w-10" />
        <Skeleton className="h-4 w-14" />
      </div>
      <div className="content-reader-grid">
        {/* The text starts below the row with the reading note and the view switch. */}
        <div className="pt-[52px]">
          <TextSkeleton />
        </div>
        <div className="flex flex-col gap-3">
          <Skeleton className="mb-1 h-4 w-10" />
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-4 w-3/4" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Text exactly as stored, under the path it came from. */
function FileBlock({ text, label, lang }: { text: string; label: string; lang: ConsoleLanguage }) {
  return (
    <CodeBlock>
      <CodeBlockHeader>
        <CodeBlockTitle title={label}>
          <FileText aria-hidden="true" />
          {label}
        </CodeBlockTitle>
        <CodeBlockActions>
          <CodeCopyButton value={text} lang={lang} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeText text={text} language={fileLanguage(label, text)} aria-label={label} />
    </CodeBlock>
  );
}
