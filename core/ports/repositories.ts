import type { ActionChip, ActionLogEntry, NewAction } from "../domain/action-log";
import type { PreparedVacancy } from "../domain/cards";
import type { ContactKind } from "../domain/ocr-validate";
import type { DeviceSyncRepository } from "./device-sync";
import type { TagFilterState } from "../domain/tag-filter";
import type { SyncRun, SyncRunPatch } from "../domain/sync";
import type {
  ListWindow,
  TagRef,
  TagSnapshot,
  TagSummary,
  UpsertManyResult,
  UpsertResult,
  VacancyDetail,
  VacancyFacts,
  VacancyStatus,
  VacancySummary,
  VacancyTab,
} from "../domain/models";

export interface VacancyRepository {
  upsert(prepared: PreparedVacancy, now: Date): Promise<UpsertResult>;
  /**
   * Writes a crawl's cards in one pass, with the same rules as `upsert`.
   * A repeated `externalId` in one batch ends as its last card and its earlier
   * occurrences count as updates, the same as sequential `upsert` calls.
   */
  upsertMany(prepared: PreparedVacancy[], now: Date): Promise<UpsertManyResult>;
  /** Marks as removed every vacancy not seen since `runStartedAt`. */
  archiveMissing(runStartedAt: Date, now: Date): Promise<number>;
  list(tab: VacancyTab, now: Date, window?: ListWindow): Promise<VacancySummary[]>;
  count(
    tab: VacancyTab,
    now: Date,
    search?: string | null,
    filter?: TagFilterState,
  ): Promise<number>;
  /** Whether the base holds at least one vacancy row, hidden and archived included. */
  hasAny(): Promise<boolean>;
  get(id: number, now: Date): Promise<VacancyDetail | null>;
  getFacts(id: number): Promise<VacancyFacts | null>;
  /** Facts for every id the base holds; unknown ids are absent from the map. */
  getFactsMany(ids: number[]): Promise<Map<number, VacancyFacts>>;
  readContactImages(imageHashes: string[]): Promise<Map<string, string>>;
  countTagsInTab(tab: VacancyTab, now: Date): Promise<TagSummary[]>;
  countUntaggedInTab(tab: VacancyTab, now: Date): Promise<number>;
  resolveTagFilter(
    rawTags: string | string[] | undefined,
    rawMode: string | string[] | undefined,
  ): Promise<TagFilterState>;
}

export interface StateRepository {
  setVacancyState(
    vacancyId: number,
    patch: { status?: VacancyStatus; note?: string | null },
    now: Date,
  ): Promise<void>;
  /**
   * Sets the status of every listed vacancy and keeps each existing note;
   * vacancy ids the base does not hold are left alone.
   */
  setVacancyStatusMany(ids: number[], status: VacancyStatus, now: Date): Promise<void>;
  hideEmployer(unp: string, company: string | null, now: Date): Promise<void>;
  unhideEmployer(unp: string, now?: Date): Promise<number>;
  getHiddenEmployer(unp: string): Promise<{ company: string | null } | null>;
}

export interface TagRepository {
  list(): Promise<TagSummary[]>;
  get(id: number): Promise<TagRef | null>;
  knownIds(): Promise<number[]>;
  create(name: string, color: string, now: Date): Promise<TagRef>;
  update(id: number, name: string, color: string, now?: Date): Promise<TagRef>;
  delete(id: number, now?: Date): Promise<TagRef>;
  restore(snapshot: TagSnapshot, now: Date): Promise<TagRef>;
  vacancyIdsFor(tagId: number): Promise<number[]>;
  setVacancyTag(vacancyId: number, tagId: number, attached: boolean, now: Date): Promise<void>;
}

export interface SettingsRepository {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, now: Date): Promise<void>;
}

export interface ActionLogRepository {
  record(entry: NewAction, now: Date): Promise<void>;
  readRecent(limit?: number): Promise<ActionChip[]>;
  getEntry(id: number): Promise<ActionLogEntry | null>;
  remove(id: number): Promise<void>;
}

export interface SyncRunRepository {
  start(pid: number | null, now: Date): Promise<SyncRun>;
  update(id: number, patch: SyncRunPatch, now: Date): Promise<void>;
  finish(
    id: number,
    status: Exclude<SyncRun["status"], "running">,
    patch: SyncRunPatch | undefined,
    now: Date,
  ): Promise<void>;
  getCurrent(): Promise<SyncRun | null>;
  getLast(): Promise<SyncRun | null>;
  getLastCompleted(): Promise<SyncRun | null>;
}

export interface CachedOcrRow {
  imageHash: string;
  kind: ContactKind;
  text: string;
}

export interface OcrCandidate {
  imageHash: string;
  kind: ContactKind;
}

export interface OcrCacheWrite {
  imageHash: string;
  engine: string;
  kind: ContactKind;
  text: string;
  valid: boolean;
  createdAt: string;
}

export interface ContactTextUpdate {
  imageHash: string;
  value: string | null;
  valueRaw: string;
  valid: boolean;
}

export interface OcrRepository {
  readCache(engineVersion: string): Promise<CachedOcrRow[]>;
  findCandidates(engineVersion: string, maxAttempts: number): Promise<OcrCandidate[]>;
  upsertCache(entry: OcrCacheWrite): Promise<void>;
  /** Writes many cache rows at once; the same rules as `upsertCache`. */
  upsertCaches(entries: OcrCacheWrite[]): Promise<void>;
  applyContactText(
    imageHash: string,
    value: string | null,
    valueRaw: string,
    valid: boolean,
  ): Promise<void>;
  /** Applies many recognised texts in one pass; later entries win for one image. */
  applyContactTexts(updates: ContactTextUpdate[]): Promise<void>;
}

export interface Repositories {
  vacancies: VacancyRepository;
  state: StateRepository;
  tags: TagRepository;
  settings: SettingsRepository;
  actions: ActionLogRepository;
  syncRuns: SyncRunRepository;
  ocr: OcrRepository;
  deviceSync: DeviceSyncRepository;
  /**
   * Runs several writes as one unit: commits when `work` resolves, rolls back
   * when it rejects, and queues other calls until it settles. Use only the `tx`
   * repositories passed to `work`: calling the outer repositories from inside
   * `work` must reject rather than queue behind the open transaction.
   */
  transaction<T>(work: (tx: Repositories) => Promise<T>): Promise<T>;
}
