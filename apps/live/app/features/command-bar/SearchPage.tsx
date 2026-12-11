/**
 * `/:ui/search?q=` (tech-live §1, §4.4; concept-live §8): full moment search through `/api/search`,
 * grouped by shiur with the field each hit matched. The query lives in the URL, so a search can be
 * shared and the back button works. While typing, the search runs after 250 ms of idle (≥ 3
 * characters); Enter runs it at once.
 *
 * When the API cannot be reached (offline, error, timeout, bad response) the page shows the client
 * engine's shiur-level matches with a visible "Showing shiur-level results" notice.
 *
 * Entity filters (C3.6) are corpus ids in the URL under the Worker's own parameter names
 * (`&topic=hester-panim&person=baal-shem-tov`). An entity suggestion offers "Search within"; each
 * active filter is a removable chip labelled from the quick index. The corpus-entity label (concept-live
 * E.3) appears once on the page whenever an entity is shown.
 *
 * This page is the only command-bar code that loads `corpus.json` (shiur titles and summaries for the
 * result rows), so it is fetched on the search route only (corpus-wave-plan §4).
 */
import { countBucket, lenBucket } from "@emunas/analytics";
import type { Ed } from "@emunas/corpus/public";
import { corpusLabel, notice, scriptOf, type UiLang } from "@emunas/i18n";
import { useEffect, useMemo, useRef, useState, type FormEvent, type JSX } from "react";
import { Link, useSearchParams } from "react-router";
import { track } from "../../analytics/index.ts";
import { loadCorpus, type CorpusRow } from "./live-data.ts";
import { tFor, useUi } from "../../i18n/index.ts";
import { audioAllows, readingLang, useSettings } from "../../shell/settings.ts";
import { useLoad } from "../today/use-data.ts";
import { ENTITY_FILTER_KINDS, type EntityFilterKind } from "./api.ts";
import type { QuickSearch } from "./engine.ts";
import { ApiGroups, FallbackList } from "./Results.tsx";
import { entityName, SuggestionLabel } from "./SuggestionLabel.tsx";
import { filtersFromParams, filtersKey, groupByShiur, parseFiltersKey, IDLE_MS, MIN_IDLE_CHARS, suggestionHref, suggestionId, withFilter } from "./model.ts";
import { searchT } from "./strings.ts";
import { searchStyles as s } from "./styles.ts";
import { useFullSearch, useQuickSearch, useSuggestions, type FullState } from "./use-search.ts";

const PAGE_SIZE = 20;

function useCorpusRows(): ReadonlyMap<string, CorpusRow> {
  const corpus = useLoad(() => loadCorpus(), []);
  return useMemo(
    () => new Map(corpus.status === "ok" ? corpus.data.shiurim.map((r) => [r.id, r] as const) : []),
    [corpus],
  );
}

export function SearchPage(): JSX.Element {
  const ui = useUi();
  const t = searchT(ui);
  const [params, setParams] = useSearchParams();
  const urlQ = (params.get("q") ?? "").trim();
  const [value, setValue] = useState(urlQ);
  const lastSet = useRef(urlQ);
  const audioFilter = useSettings((st) => st.audio);
  const read = useSettings((st) => readingLang(st, ui));
  const rows = useCorpusRows();
  const quick = useQuickSearch(ui, true);
  const fKey = filtersKey(filtersFromParams(params));
  const filters = useMemo(() => parseFiltersKey(fKey), [fKey]);
  const full = useFullSearch(urlQ || null, {
    ui,
    limit: PAGE_SIZE,
    filters,
    ...(audioFilter === "both" ? {} : { audio: [audioFilter] }),
  });

  // Analytics: one `search` per settled query (idle typing coalesces to the last one), as buckets
  // only: never the query itself.
  const counted = useRef<string | null>(null);
  const st = full.state;
  useEffect(() => {
    const done = st.phase === "api" || (st.phase === "fallback" && st.hits !== null);
    if (!done || st.q === "") return;
    const key = `${st.q}\n${fKey}\n${audioFilter}`;
    if (counted.current === key) return;
    counted.current = key;
    const n = st.phase === "api" ? (st.next === null ? (st.pages[0]?.results.length ?? 0) : PAGE_SIZE + 1) : (st.hits?.length ?? 0);
    track(
      "search",
      {
        results: countBucket(n),
        qlen: lenBucket(st.q),
        zero: n === 0,
        mode: st.phase,
        filters: Math.min(
          ENTITY_FILTER_KINDS.reduce((sum, kind) => sum + (filters[kind]?.length ?? 0), 0),
          20,
        ),
        script: scriptOf(st.q),
      },
      { coalesce: "search" },
    );
  });

  // The URL changed from outside (command bar, back button): show that query in the field.
  useEffect(() => {
    if (urlQ !== lastSet.current) {
      lastSet.current = urlQ;
      setValue(urlQ);
    }
  }, [urlQ]);

  function setQuery(q: string, replace: boolean) {
    const v = q.trim();
    if (v === urlQ) return;
    lastSet.current = v;
    const next = new URLSearchParams(params);
    if (v) next.set("q", v);
    else next.delete("q");
    setParams(next, { replace, preventScrollReset: true });
  }

  // Search after 250 ms of idle while typing.
  useEffect(() => {
    const v = value.trim();
    if (v === urlQ || [...v].length < MIN_IDLE_CHARS) return;
    const id = setTimeout(() => setQuery(v, true), IDLE_MS);
    return () => clearTimeout(id);
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setQuery(value, false);
  }

  function setFilter(kind: EntityFilterKind, id: string, on: boolean) {
    setParams(withFilter(params, kind, id, on), { preventScrollReset: true });
  }

  const typed = value.trim();
  const suggestions = useSuggestions(quick.engine, typed, 6);
  const active = ENTITY_FILTER_KINDS.flatMap((kind) => (filters[kind] ?? []).map((id) => ({ kind, id })));
  const showsEntity = active.length > 0 || suggestions.some((sg) => sg.type === "entity");

  return (
    <article className={s.page} aria-busy={full.state.phase === "loading"}>
      <h1 className={s.title}>{tFor(ui)("page.search")}</h1>
      <p className={s.lead}>{t("search.lead")}</p>
      <form className={s.form} role="search" aria-label={t("search.form")} onSubmit={onSubmit}>
        <label className={s.visuallyHidden} htmlFor="search-q">
          {t("search.input")}
        </label>
        <input
          id="search-q"
          className={s.input}
          type="search"
          name="q"
          dir="auto"
          autoComplete="off"
          enterKeyHint="search"
          placeholder={searchT(ui)("cb.placeholder")}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button className={s.button} type="submit">
          {t("search.submit")}
        </button>
      </form>
      {suggestions.length > 0 ? (
        <nav aria-label={t("cb.goTo")}>
          <ul className={s.chips} data-testid="search-suggestions">
            {suggestions.map((sg) => {
              const filterable =
                sg.type === "entity" && !(filters[sg.kind] ?? []).includes(sg.id) ? { kind: sg.kind, id: sg.id, name: entityName(sg.labels, ui) } : null;
              return (
                <li key={suggestionId(sg)}>
                  <Link className={s.chip} to={suggestionHref(ui, sg)}>
                    <SuggestionLabel sg={sg} ui={ui} />
                  </Link>
                  {filterable ? (
                    <button
                      className={s.chipAction}
                      type="button"
                      data-filter={`${filterable.kind}:${filterable.id}`}
                      onClick={() => setFilter(filterable.kind, filterable.id, true)}
                    >
                      {t("search.filter.add", { name: filterable.name })}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}
      {active.length > 0 ? (
        <ActiveFilters active={active} engine={quick.engine} ui={ui} onRemove={(kind, id) => setFilter(kind, id, false)} />
      ) : null}
      {showsEntity ? (
        <p className={s.aiNote} data-testid="entity-label">
          {corpusLabel("label.grouped", ui)}
        </p>
      ) : null}
      <Body state={full.state} more={full.more} ui={ui} read={read} rows={rows} audioFilter={audioFilter} />
    </article>
  );
}

function ActiveFilters(props: {
  active: { kind: EntityFilterKind; id: string }[];
  engine: QuickSearch | null;
  ui: UiLang;
  onRemove: (kind: EntityFilterKind, id: string) => void;
}): JSX.Element {
  const { active, engine, ui, onRemove } = props;
  const t = searchT(ui);
  return (
    <div className={s.filters} data-testid="search-filters">
      <span className={s.muted}>{t("search.filters")}</span>
      <ul className={s.chips}>
        {active.map(({ kind, id }) => {
          const e = engine?.entity(kind, id);
          // Until the engine has loaded (or for an id without a Live page), the id stands in.
          const name = e ? entityName(e.labels, ui) : id;
          return (
            <li key={`${kind}:${id}`} className={s.chip} data-active-filter={`${kind}:${id}`}>
              <span>
                {t(`cb.type.${kind}`)}: {name}
              </span>
              <button
                className={s.chipAction}
                type="button"
                aria-label={t("search.filter.remove", { name })}
                onClick={() => onRemove(kind, id)}
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Body(props: {
  state: FullState;
  more: () => void;
  ui: UiLang;
  read: UiLang;
  rows: ReadonlyMap<string, CorpusRow>;
  audioFilter: "both" | Ed;
}): JSX.Element {
  const { state, more, ui, read, rows, audioFilter } = props;
  const t = searchT(ui);
  const status = (text: string) => (
    <p className={s.muted} role="status" data-testid="search-status">
      {text}
    </p>
  );

  switch (state.phase) {
    case "idle":
      return status(t("search.empty"));
    case "loading":
      return status(t("cb.searching"));
    case "api": {
      const groups = groupByShiur(state.pages);
      const count = groups.reduce((n, g) => n + g.hits.length, 0);
      if (groups.length === 0) return status(t("search.noResults", { q: state.q }));
      return (
        <>
          <p className={s.muted} role="status" data-testid="search-status">
            {t("search.summary", { count, shiurim: t("search.shiurim", { count: groups.length }) })}
          </p>
          <p className={s.aiNote}>{notice("aiNotesShort", ui)}</p>
          <ApiGroups groups={groups} rows={rows} ui={ui} read={read} />
          {state.stale ? <p className={s.notice}>{t("search.restart")}</p> : null}
          {state.next ? (
            <button className={s.button} type="button" onClick={more} disabled={state.loadingMore}>
              {state.loadingMore ? t("cb.searching") : t("search.more")}
            </button>
          ) : null}
        </>
      );
    }
    case "fallback": {
      const hits = (state.hits ?? []).filter((h) => h.lang === null || audioAllows(audioFilter, h.lang));
      return (
        <>
          <div className={s.notice} role="status" data-testid="fallback-notice">
            <strong>{t("cb.fallback")}</strong>
            <p className={s.muted}>{t(state.reason === "offline" ? "cb.fallback.offline" : "cb.fallback.failed")}</p>
          </div>
          {state.hits === null ? (
            <p className={s.muted}>{t("cb.searching")}</p>
          ) : hits.length === 0 ? (
            <p className={s.muted}>{t("search.noResults", { q: state.q })}</p>
          ) : (
            <>
              <p className={s.aiNote}>{notice("aiNotesShort", ui)}</p>
              <FallbackList hits={hits} rows={rows} ui={ui} read={read} />
            </>
          )}
        </>
      );
    }
  }
}
