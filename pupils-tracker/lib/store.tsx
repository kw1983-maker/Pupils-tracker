"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  ReactNode,
} from "react";
import {
  Class,
  Pupil,
  Assignment,
  Submissions,
  Attendance,
  AttendanceStatus,
  BehaviorRecord,
  BehaviorType,
  HomeworkReminder,
  NextSpelling,
  CalendarEvent,
  BadgeAward,
  PetPurchase,
  RemedialScore,
  LessonMaterial,
} from "./types";
import { ROSTERS } from "./rosters";
import { WITHDRAWN } from "./roster-withdrawals";
import {
  WEEKDAY_TABS,
  currentWeekDateForTab,
  type ParsedPlan,
  type AbsenteeInfo,
} from "./lesson-plan";
import { parseSpreadsheetId } from "./google-sheets-url";
import { behaviorDelta } from "./behaviors";
import { assignClassAvatars, avatarSrc } from "./avatars";
import { exportWeeklyAttendanceWorkbook } from "./attendance-export";
import { shortenName } from "./pupil-name";
import { useAuth, getDeviceId } from "./auth";
import type { BoardCommand, RemoteCommand } from "./remote-protocol";
import { parseBoardCommand } from "./remote-protocol";
import {
  saveMetadata,
  subscribeMetadata,
  subscribeClassState,
  saveHistoryRecord,
  fetchHistoryRecords,
  deleteHistoryRecord,
  sendRemoteCommand,
} from "./firebase";
import {
  applyClassDiff,
  archiveIfNeeded,
  diffClass,
  knownArchiveCount,
  loadArchives,
  loadFullStore,
  seedClass,
  withArchives,
  writeBoardCommand,
  writeClassChanges,
} from "./class-sync";
import { applyEarlyEdits, earlyEdits } from "./early-edits";
import {
  DEFAULT_PBD_PJ_BY_CLASS_NAME,
  type PbdSubject,
} from "./pbd-subjects";

// Simple ID generator without needing crypto context
export const generateId = () => Math.random().toString(36).substring(2, 10);

export const todayISO = () => new Date().toISOString().split("T")[0];

// One reversible award: the record ids it created and a label for the Undo button.
type UndoAction = { kind: "behavior" | "badge"; ids: string[]; label: string };

// Behaviour points that arrived from another device (e.g. awarded on the
// phone while the board is on the projector). `seq` bumps on every arrival so
// a listener can celebrate each batch exactly once.
export type RemoteAwards = { seq: number; records: BehaviorRecord[] };

export type RemoteBoardCommand = {
  seq: number;
  cmdId: string;
  command: RemoteCommand;
};

// The metadata fields written by saveMetadata, serialised so the sync effect
// can tell "nothing changed since the last write/receive" and skip echoing.
function metadataJson(s: StoreShape): string {
  return JSON.stringify([
    s.classes,
    s.currentClassId,
    s.lessonPlanUrl ?? "",
    s.classAliases ?? {},
    s.pbdSheetUrls ?? {},
    s.lessonMaterials ?? [],
    s.pbdPjSheetUrls ?? {},
  ]);
}

// Status of the debounced auto-sync to the live lesson-plan Google Sheet
// (app/api/lesson-plan-sheet). "idle" means no valid sheet link is set yet.
export type LessonPlanSyncStatus =
  | { state: "idle" }
  | { state: "syncing" }
  | { state: "synced"; at: number; updatedCount: number }
  | { state: "error"; error: string; message: string; serviceAccountEmail?: string };

// Bump this key when the seeded shape changes so stale local data is replaced.
const STORE_KEY = "pupil-tracker-v4";
// Performance score: every pupil starts at PERFORMANCE_BASE and moves by the
// signed points of each behaviour entry (see `behaviorDelta`). Homework does not
// affect the score.
const PERFORMANCE_BASE = 80;
// Class order matches the sheets in docs/References/namelist.xlsx (see lib/rosters.ts).
const DEFAULT_CLASS_NAMES = ["2B", "2D", "2F", "1B", "1E"];

// A saved class snapshot in Firestore `history/` (see saveHistoryRecord).
// Older snapshots may lack fields added since, hence Partial.
export type SnapshotRecord = Partial<ClassData> & {
  id: string;
  name: string;
  timestamp: string;
};

export interface ClassData {
  pupils: Pupil[];
  assignments: Assignment[];
  submissions: Submissions;
  attendance: Attendance;
  behavior: BehaviorRecord[];
  // Pupil IDs the monitor/teacher has flagged to watch right now (behavior).
  watchList: string[];
  // Class-wide homework reminders flashing in "Needs attention" until deleted.
  homeworkReminders: HomeworkReminder[];
  // Next spelling/dictation sitting (date + number); shown on the Dashboard.
  nextSpelling: NextSpelling | null;
  // Dated calendar events; upcoming ones surface in "Needs attention".
  calendarEvents: CalendarEvent[];
  // Digital badges the teacher has awarded to pupils (Students tab).
  badges: BadgeAward[];
  // Superpowers bought for pupils' pets with their marks (Pets tab).
  petPurchases: PetPurchase[];
  // Recorded plays of Remedial-tab activities by band 1/2 pupils (Remedial tab).
  remedialScores: RemedialScore[];
  // Latest board-remote command on this class. Rides the same Firestore doc
  // as marks, so Keep quiet / timer on the phone appear on the projector.
  boardCommand?: BoardCommand | null;
}

interface StoreShape {
  classes: Class[];
  currentClassId: string;
  data: Record<string, ClassData>;
  teacherId?: string | null;
  // Lesson plan (Resources tab): the weekly Google-Sheet link, the parsed
  // structure of the uploaded .xlsx, and any teacher-set class-name aliases
  // (normalized sheet "Class" value -> app class id). The uploaded workbook
  // bytes live in IndexedDB, not here. lessonPlanUrl and classAliases also
  // sync to Firestore (see saveMetadata/loadFullStore); lessonPlan itself
  // stays local/derived — it's automatically refetched from the live sheet
  // whenever lessonPlanUrl is set (see the sync effect below).
  lessonPlanUrl?: string;
  lessonPlan?: ParsedPlan | null;
  classAliases?: Record<string, string>;
  // classId -> dateISO -> shortened absentee names this sync mechanism wrote
  // into that date's Reflection cell last time (see the sync effect below).
  // Diffing cache for appendNotAchievedNames; also backed by the class roster
  // wipe so a reused weekly sheet can't keep last week's names. Local-only.
  lastSyncedAbsentees?: Record<string, Record<string, string[]>>;
  // classId -> that class's "Rekod Perkembangan Murid_BI" Google Sheet link
  // (one spreadsheet per class, unlike the single shared lessonPlanUrl).
  // Also synced to Firestore, same as classAliases.
  pbdSheetUrls?: Record<string, string>;
  // classId -> that class's "Rekod Perkembangan Murid_PJ" Google Sheet link.
  // Seeded for known classes (see DEFAULT_PBD_PJ_BY_CLASS_NAME); synced like
  // pbdSheetUrls.
  pbdPjSheetUrls?: Record<string, string>;
  // Teacher-saved Google Drive / Slides / YouTube lesson materials, each openable
  // with one tap on the Spelling/Dictation board (Resources tab). Teacher-wide
  // (not per-class) and synced to Firestore, same as pbdSheetUrls.
  lessonMaterials?: LessonMaterial[];
}

function emptyClassData(): ClassData {
  // Start blank: no assignment columns until the teacher adds them.
  return {
    pupils: [],
    assignments: [],
    submissions: {},
    attendance: {},
    behavior: [],
    watchList: [],
    homeworkReminders: [],
    nextSpelling: null,
    calendarEvents: [],
    badges: [],
    petPurchases: [],
    remedialScores: [],
    boardCommand: null,
  };
}

const normName = (n: string) => n.trim().replace(/\s+/g, " ").toUpperCase();

// Remove pupils listed in WITHDRAWN (they left after the class was seeded) from
// every class, incl. their watch-list entries. Returns `s` unchanged when there
// is nothing to remove, so it can run after every data change without churn.
function dropWithdrawn(s: StoreShape): StoreShape {
  let data: Record<string, ClassData> | null = null;
  for (const c of s.classes) {
    const withdrawn = new Set((WITHDRAWN[c.name] ?? []).map(normName));
    const cur = s.data[c.id];
    if (!cur || !withdrawn.size) continue;
    const gone = new Set(
      cur.pupils.filter((p) => withdrawn.has(normName(p.name))).map((p) => p.id)
    );
    if (!gone.size) continue;
    data = data ?? { ...s.data };
    data[c.id] = {
      ...cur,
      pupils: cur.pupils.filter((p) => !gone.has(p.id)),
      watchList: (cur.watchList ?? []).filter((id) => !gone.has(id)),
    };
  }
  return data ? { ...s, data } : s;
}

// A class pre-filled with the exact roster from docs/References/namelist.xlsx
// (via lib/rosters.ts). Assignments/submissions/attendance/behavior start empty.
function rosterClassData(className: string): ClassData {
  const names = ROSTERS[className] ?? [];
  return {
    pupils: names.map((name) => ({ id: generateId(), name })),
    assignments: [],
    submissions: {},
    attendance: {},
    behavior: [],
    watchList: [],
    homeworkReminders: [],
    nextSpelling: null,
    calendarEvents: [],
    badges: [],
    petPurchases: [],
    remedialScores: [],
    boardCommand: null,
  };
}

/**
 * Fold one class's cloud document over what is already on this device.
 *
 * Cloud wins, with one exception: a field the cloud document does not have AT
 * ALL is treated as "this doc predates the feature", not as "the user cleared
 * it", so local data survives an older document rather than being erased by it.
 * An explicit value from cloud — even an empty array — always wins, so a real
 * deletion made on another device still syncs.
 *
 * Both exceptions here were live bugs. Without the petPurchases one, a doc saved
 * before the shop existed wiped every power a class had bought. Without the
 * unlockedSpecies one, it silently re-locks pets pupils have earned, which is
 * worse: the marks are still there, but the English they answered for is gone.
 *
 * Exported so it can be tested. It runs inside a setStore callback, where
 * nothing can reach it.
 */
export function mergeCloudClassData(
  cloud: ClassData,
  local: ClassData | undefined
): ClassData {
  const localUnlocks = new Map(
    (local?.pupils ?? []).map((p) => [p.id, p.unlockedSpecies])
  );
  return {
    ...cloud,
    pupils: (cloud.pupils ?? []).map((p) => {
      if (p.unlockedSpecies !== undefined) return p;
      const kept = localUnlocks.get(p.id);
      return kept?.length ? { ...p, unlockedSpecies: kept } : p;
    }),
    petPurchases:
      cloud.petPurchases !== undefined
        ? cloud.petPurchases
        : local?.petPurchases ?? [],
    nextSpelling:
      cloud.nextSpelling !== undefined
        ? cloud.nextSpelling
        : local?.nextSpelling ?? null,
    boardCommand:
      cloud.boardCommand !== undefined
        ? cloud.boardCommand
        : local?.boardCommand ?? null,
  };
}

function freshStore(): StoreShape {
  const classes = DEFAULT_CLASS_NAMES.map((name) => ({ id: generateId(), name }));
  const data: Record<string, ClassData> = {};
  classes.forEach((c) => (data[c.id] = rosterClassData(c.name)));
  return ensureDefaultPjUrls({
    classes,
    currentClassId: classes[0].id,
    data,
    teacherId: null,
    lessonMaterials: [],
  });
}

/** Fill in known PJ Rekod links for classes that don't have one saved yet. */
function ensureDefaultPjUrls(store: StoreShape): StoreShape {
  const urls = { ...(store.pbdPjSheetUrls ?? {}) };
  let changed = false;
  for (const c of store.classes) {
    const def = DEFAULT_PBD_PJ_BY_CLASS_NAME[c.name];
    if (def && !urls[c.id]) {
      urls[c.id] = def;
      changed = true;
    }
  }
  return changed ? { ...store, pbdPjSheetUrls: urls } : store;
}

// Local cache only. The teacherId (cloud key) is NOT taken from localStorage —
// it is always the signed-in account's uid, set by the reconcile effect below.
function loadStore(): StoreShape {
  if (typeof window === "undefined") return freshStore();
  try {
    const saved = window.localStorage.getItem(STORE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as StoreShape;
      if (parsed?.classes?.length) {
        return ensureDefaultPjUrls({ ...parsed, teacherId: null });
      }
    }
  } catch {
    /* ignore */
  }
  return freshStore();
}

interface TrackerContextValue {
  hydrated: boolean;
  // True once the initial cloud reconcile (if any) has settled — see
  // `cloudReconciled` state in TrackerProvider. Consumers that write
  // currentClassId on mount (e.g. the lesson-plan auto class-switch) should
  // wait for this so their write isn't clobbered by a later-resolving fetch.
  cloudReconciled: boolean;
  teacherId: string | null;
  syncStatus: "synced" | "saving" | "offline" | "error";

  // classes
  classes: Class[];
  currentClassId: string;
  currentClassName: string;
  setCurrentClass: (id: string) => void;
  addClass: (name: string) => void;
  renameClass: (id: string, name: string) => void;
  removeClass: (id: string) => void;
  loadSampleData: () => void;
  syncRoster: () => void;

  // lesson plan (Resources tab)
  lessonPlanUrl: string;
  lessonPlan: ParsedPlan | null;
  classAliases: Record<string, string>;
  setLessonPlanUrl: (url: string) => void;
  setLessonPlan: (plan: ParsedPlan | null) => void;
  setClassAlias: (normalizedRaw: string, classId: string) => void;
  // Absentee count/total/names for a class on a date, read from any class's
  // records (not just the current one) — used to write back into the plan.
  getAbsenteeInfo: (classId: string, dateISO: string) => AbsenteeInfo | null;
  // Any class's pupil roster (not just the current one) — used when
  // importing a past lesson-plan file spanning multiple classes.
  getClassPupils: (classId: string) => Pupil[];
  // Any class's whole data slice (phone reminders read every class at once).
  getClassData: (classId: string) => ClassData | undefined;
  // Debounced auto-sync to the live Google Sheet (fires on attendance/link
  // changes); retry re-triggers it on demand, e.g. after sharing the sheet.
  lessonPlanSyncStatus: LessonPlanSyncStatus;
  retryLessonPlanSync: () => void;

  // PBD "Rekod Perkembangan Murid" Google Sheet links, one BI + optional PJ
  // per class. pbdSheetUrl/setPbdSheetUrl (and the PJ twins) are scoped to the
  // current class, like the current-class data slice below.
  pbdSheetUrl: string;
  setPbdSheetUrl: (url: string) => void;
  pbdPjSheetUrl: string;
  setPbdPjSheetUrl: (url: string) => void;
  // Raw classId -> Sheet URL maps for every class, not just the current one —
  // used when importing a past lesson-plan file spanning multiple classes.
  pbdSheetUrls: Record<string, string>;
  pbdPjSheetUrls: Record<string, string>;
  /** BI or PJ sheet URL for any class (falls back to seeded PJ defaults). */
  getPbdSheetUrl: (classId: string, subject: PbdSubject) => string;

  // Lesson materials (Resources tab): teacher-saved Drive/Slides/YouTube links,
  // each openable with one tap on the board. Teacher-wide, synced to Firestore.
  lessonMaterials: LessonMaterial[];
  addLessonMaterial: (title: string, url: string) => void;
  removeLessonMaterial: (id: string) => void;

  // current-class data (same shape the pages already consume)
  pupils: Pupil[];
  assignments: Assignment[];
  submissions: Submissions;
  attendance: Attendance;
  behavior: BehaviorRecord[];
  watchList: string[];
  homeworkReminders: HomeworkReminder[];
  nextSpelling: NextSpelling | null;
  calendarEvents: CalendarEvent[];
  badges: BadgeAward[];
  petPurchases: PetPurchase[];
  remedialScores: RemedialScore[];

  // Unique avatar URL for a pupil within the current class (collision-free);
  // falls back to the plain name-hash for non-pupil labels.
  avatarFor: (name: string) => string;

  // pupils
  addPupils: (names: string[]) => void;
  removePupil: (pupilId: string) => void;
  updatePupilNotes: (pupilId: string, notes: string) => void;

  // pets (Pets tab) — cosmetic only; EXP is derived, not stored.
  setPupilPet: (pupilId: string, species: string) => void;
  /** Grant a locked species to one pupil after they pass its quiz. */
  unlockSpecies: (pupilId: string, species: string) => void;
  setPupilPetName: (pupilId: string, name: string) => void;
  // Record the evolution stage whose hatching ceremony has been shown.
  markPetStageSeen: (pupilId: string, stageId: string) => void;
  // Choose the backdrop a pupil's pet stands in front of.
  setPupilPetScene: (pupilId: string, sceneId: string) => void;
  // Put the pet's super suit on or take it off (lib/pet-suits.ts).
  setPupilPetSuitOn: (pupilId: string, on: boolean) => void;
  clearPupilPet: (pupilId: string) => void;

  // behavior watch list (monitor)
  addToWatch: (pupilId: string) => void;
  removeFromWatch: (pupilId: string) => void;

  // homework reminders (class-wide, shown in "Needs attention")
  addHomeworkReminder: (type: string, info: string) => void;
  removeHomeworkReminder: (id: string) => void;

  // next spelling/dictation sitting (Spelling tab → Dashboard)
  setNextSpelling: (date: string, type: "Spelling" | "Dictation", number: string) => void;
  clearNextSpelling: () => void;

  // calendar events (dated; upcoming ones shown in "Needs attention")
  addCalendarEvent: (date: string, title: string, note: string) => void;
  updateCalendarEvent: (
    id: string,
    fields: { date?: string; title?: string; note?: string }
  ) => void;
  removeCalendarEvent: (id: string) => void;

  // assignments
  addAssignment: (date: string, title: string) => void;
  removeAssignment: (assignmentId: string) => void;

  // submissions
  toggleSubmission: (assignmentId: string, pupilId: string) => void;
  toggleAllForAssignment: (assignmentId: string) => void;

  // attendance
  setAttendance: (date: string, pupilId: string, status: AttendanceStatus) => void;
  markAllPresent: (date: string) => void;
  unmarkAll: (date: string) => void;

  // behavior
  addBehavior: (
    pupilId: string,
    type: BehaviorType,
    points: number,
    note: string
  ) => void;
  // Award the same points/reason to several pupils (or the whole class) at once.
  addBehaviorToMany: (
    pupilIds: string[],
    type: BehaviorType,
    points: number,
    note: string
  ) => void;
  removeBehavior: (id: string) => void;
  // Edit a logged entry after the fact (points / type / note).
  updateBehavior: (
    id: string,
    patch: { type?: BehaviorType; points?: number; note?: string }
  ) => void;

  // badges (Students tab)
  awardBadge: (pupilId: string, badgeId: string, note: string) => void;
  removeBadge: (id: string) => void;

  // remedial activity scores (Remedial tab)
  addRemedialScore: (
    pupilName: string,
    activityId: string,
    activityTitle: string,
    score: number
  ) => void;
  updateRemedialScore: (id: string, score: number) => void;
  removeRemedialScore: (id: string) => void;

  // Undo the most recent award (behaviour single/batch, or badge). In-memory
  // only — resets on reload, since undo is for "oops, just now".
  undoLast: () => void;
  lastUndoLabel: string | null;

  // Pet EXP: the sum of a pupil's positive-behaviour points. Pets only grow, so
  // negative marks are ignored here (they still affect the performance score).
  getPupilExp: (pupilId: string) => number;
  // Marks a pupil still has to spend: everything earned, less everything spent
  // on pet superpowers. Never negative.
  getPupilBalance: (pupilId: string) => number;
  // Power ids this pupil's pet already owns.
  getPupilPowers: (pupilId: string) => string[];
  // Buy a superpower. Returns false (and records nothing) when it is already
  // owned or the pupil cannot afford it.
  buyPetPower: (pupilId: string, powerId: string, cost: number) => boolean;
  // Undo a purchase, refunding its marks.
  refundPetPower: (purchaseId: string) => void;

  // derived helpers
  getPupilScore: (pupilId: string) => { score: number; total: number };
  getPerformanceScore: (pupilId: string) => {
    score: number;
    positives: number;
    negatives: number;
  };
  exportToCSV: () => void;
  // Download one .xlsx with every class's Mon–Fri attendance for the week
  // containing weekDateISO (the chosen date snaps to that week's Monday).
  exportWeeklyAttendance: (weekDateISO: string) => void;

  // Firebase sync methods
  enableSync: (key: string) => Promise<boolean>;
  disableSync: () => void;
  saveToCloud: () => Promise<void>;
  createSnapshot: (name: string) => Promise<void>;
  getSnapshots: () => Promise<SnapshotRecord[]>;
  restoreSnapshot: (snapshot: SnapshotRecord) => Promise<void>;
  deleteSnapshot: (historyId: string) => Promise<void>;

  // Points awarded on another signed-in device, for the live celebration.
  remoteAwards: RemoteAwards | null;
  // Board-remote command that arrived on the class doc (same path as marks).
  remoteBoardCommand: RemoteBoardCommand | null;
  // Stamp a command onto the open class so other devices receive it with marks.
  publishBoardCommand: (envelope: BoardCommand) => void;
}

const TrackerContext = createContext<TrackerContextValue | null>(null);

export function TrackerProvider({ children }: { children: ReactNode }) {
  // The signed-in account drives which cloud document we sync to (uid), so the
  // same data follows the user across every browser and device.
  const { user } = useAuth();
  const [hydrated, setHydrated] = useState(false);
  const [store, setStore] = useState<StoreShape>(() => freshStore());
  const [syncStatus, setSyncStatus] = useState<"synced" | "saving" | "offline" | "error">("synced");
  // In-memory undo stack for the most recent awards (not persisted).
  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  // Live lesson-plan Sheet sync status (not persisted — recomputed on load).
  const [lessonPlanSyncStatus, setLessonPlanSyncStatus] = useState<LessonPlanSyncStatus>({
    state: "idle",
  });
  const [lessonPlanRetryNonce, setLessonPlanRetryNonce] = useState(0);
  // Gates the auto-sync effect: stays false until the initial cloud reconciliation
  // finishes, so local data can't overwrite newer cloud data on first load.
  const cloudReady = useRef(false);
  // Same signal as a reactive state (the ref alone can't be a hook dependency),
  // so other effects — e.g. the lesson-plan auto class-switch — can wait for
  // the cloud reconcile to finish before writing currentClassId, rather than
  // racing it and having their write clobbered when the cloud fetch resolves.
  const [cloudReconciled, setCloudReconciled] = useState(false);
  // Always-current store snapshot, so the reconcile effect can seed the cloud from
  // the latest local data without depending on `store` (which would re-run it).
  // Updated in an effect (declared before the effects that read it, so it runs
  // first in each commit).
  const storeRef = useRef(store);
  useEffect(() => {
    storeRef.current = store;
  }, [store]);
  // What the cloud holds, as far as this device knows: per class, the data as
  // last written or received (the baseline lib/class-sync diffs against, so
  // only changes are uploaded and just-received data is never echoed back);
  // for metadata, its JSON. Also how the listeners tell unsaved local edits.
  const syncedClass = useRef<Record<string, ClassData>>({});
  const lastSyncedMeta = useRef<string | null>(null);
  const [remoteAwards, setRemoteAwards] = useState<RemoteAwards | null>(null);
  const [remoteBoardCommand, setRemoteBoardCommand] =
    useState<RemoteBoardCommand | null>(null);
  const lastBoardCmdId = useRef<string | null>(null);
  // Set when points are given, so the next cloud save skips the debounce and
  // other devices (the board) see the new total as soon as possible.
  const urgentSync = useRef(false);
  // Each class as saved on this device when the app opened (before the cloud
  // load). Points and roll-call marks made after that, while the cloud copy is
  // still loading, are kept on top of it instead of being replaced. Used once.
  const openedData = useRef<Record<string, ClassData> | null>(null);

  // Paint from localStorage immediately — first render must never block on the
  // network (an unreachable/slow Firestore would otherwise hang on "Loading…").
  // Must run after mount: SSR renders freshStore(), and reading localStorage
  // during render would cause a hydration mismatch.
  useEffect(() => {
    const loaded = loadStore();
    openedData.current = loaded.data;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStore(loaded);
    setHydrated(true);
  }, []);

  // Reconcile with the cloud document keyed on the signed-in account's uid.
  // Re-runs if the account changes (sign out / switch account).
  useEffect(() => {
    if (!hydrated) return;
    const uid = user?.uid;
    if (!uid) {
      cloudReady.current = true;
      // Signed out: there is no cloud to reconcile with, so local data is final.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCloudReconciled(true);
      return;
    }

    cloudReady.current = false;
    setCloudReconciled(false);
    syncedClass.current = {};
    lastSyncedMeta.current = null;
    let cancelled = false;

    (async () => {
      setSyncStatus("saving");
      try {
        const cloudData = await loadFullStore(uid);
        if (cancelled) return;
        if (cloudData && cloudData.classes?.length) {
          syncedClass.current = { ...cloudData.data };
          const opened = openedData.current;
          openedData.current = null;
          // Account already has data in the cloud — it wins. lessonPlanUrl/
          // classAliases fall back to the current local value when the cloud
          // doc predates syncing them (field absent, not just empty) so they
          // aren't wiped on a device that already had them; lessonPlan itself
          // stays local — it's re-derived from the live sheet once
          // lessonPlanUrl is set (see the sync effect below).
          setStore((s) => {
            const nextData: Record<string, ClassData> = {};
            for (const [id, raw] of Object.entries(cloudData.data)) {
              const local = s.data[id];
              const fromCloud = mergeCloudClassData(raw as ClassData, local);
              // Points / roll-call marks given while this load was running.
              // (Different account or a fresh store: no matching class ids.)
              const before = opened?.[id];
              nextData[id] =
                local && before && local !== before
                  ? applyEarlyEdits(fromCloud, earlyEdits(before, local))
                  : fromCloud;
            }
            const merged: StoreShape = {
              ...s,
              classes: cloudData.classes,
              // Stay on the class already on screen (it's per-device), so the
              // phone doesn't jump class under the teacher's finger.
              currentClassId: cloudData.classes.some(
                (c) => c.id === s.currentClassId
              )
                ? s.currentClassId
                : cloudData.currentClassId,
              data: nextData,
              teacherId: uid,
              lessonPlanUrl: cloudData.lessonPlanUrl ?? s.lessonPlanUrl ?? "",
              classAliases: cloudData.classAliases ?? s.classAliases ?? {},
              pbdSheetUrls: cloudData.pbdSheetUrls ?? s.pbdSheetUrls ?? {},
              pbdPjSheetUrls: cloudData.pbdPjSheetUrls ?? s.pbdPjSheetUrls ?? {},
              lessonMaterials:
                cloudData.lessonMaterials ?? s.lessonMaterials ?? [],
            };
            return ensureDefaultPjUrls(merged);
          });
        } else {
          // First sign-in for this account — seed the cloud from local data.
          const local = storeRef.current;
          await saveMetadata(
            uid,
            local.classes,
            local.currentClassId,
            local.lessonPlanUrl,
            local.classAliases,
            local.pbdSheetUrls,
            local.lessonMaterials,
            local.pbdPjSheetUrls
          );
          for (const c of local.classes) {
            const d = local.data[c.id];
            if (!d) continue;
            await seedClass(uid, c.id, d);
            syncedClass.current[c.id] = d;
          }
          if (!cancelled) setStore((s) => ({ ...s, teacherId: uid }));
        }
        if (!cancelled) setSyncStatus("synced");
      } catch (err) {
        console.error("Failed to automatically load from cloud:", err);
        if (!cancelled) setSyncStatus("error");
      } finally {
        cloudReady.current = true;
        if (!cancelled) setCloudReconciled(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hydrated, user?.uid]);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  }, [hydrated, store]);

  // Sync state changes to Firestore when sync is enabled
  useEffect(() => {
    // Wait for the initial cloud reconciliation so we never push stale local
    // data over newer cloud data on first load.
    if (!hydrated || !cloudReady.current || !store.teacherId) return;

    const teacherId = store.teacherId;
    const currentClassId = store.currentClassId;
    const curData = store.data[currentClassId];
    const classes = store.classes;
    const lessonPlanUrl = store.lessonPlanUrl;
    const classAliases = store.classAliases;
    const pbdSheetUrls = store.pbdSheetUrls;
    const pbdPjSheetUrls = store.pbdPjSheetUrls;
    const lessonMaterials = store.lessonMaterials;

    const delay = urgentSync.current ? 0 : 300;
    urgentSync.current = false;
    const timer = setTimeout(async () => {
      const prev = syncedClass.current[currentClassId];
      const metaJson = metadataJson(storeRef.current);
      const classDirty = !!curData && curData !== prev;
      const metaDirty = lastSyncedMeta.current !== metaJson;
      if (!classDirty && !metaDirty) return;
      setSyncStatus("saving");
      try {
        // Only the changes since `prev` are uploaded (lib/class-sync.ts), so
        // one point is a few hundred bytes, not the whole class.
        if (curData && classDirty) {
          // Baseline moves before the await: a snapshot arriving meanwhile
          // already includes this write (Firestore applies it locally).
          if (prev) syncedClass.current[currentClassId] = curData;
          const wrote = await writeClassChanges(
            teacherId,
            currentClassId,
            prev,
            curData
          );
          if (wrote && !prev) syncedClass.current[currentClassId] = curData;
          // Keep the live doc small; a no-op until it passes 2000 points.
          if (wrote) void archiveIfNeeded(teacherId, currentClassId, curData);
        }
        if (metaDirty) {
          lastSyncedMeta.current = metaJson;
          await saveMetadata(
            teacherId,
            classes,
            currentClassId,
            lessonPlanUrl,
            classAliases,
            pbdSheetUrls,
            lessonMaterials,
            pbdPjSheetUrls
          );
        }
        setSyncStatus("synced");
      } catch (err) {
        console.error("Firestore sync error:", err);
        // Put the baseline back so these changes stay "unsaved": the next
        // change retries them, and the listeners keep them instead of
        // overwriting them with cloud data. ("" never matches real JSON.)
        if (prev && syncedClass.current[currentClassId] === curData) {
          syncedClass.current[currentClassId] = prev;
        }
        lastSyncedMeta.current = "";
        setSyncStatus("error");
      }
    }, delay); // short debounce: a burst of taps becomes one small write

    return () => clearTimeout(timer);
  }, [
    hydrated,
    store.classes,
    store.currentClassId,
    store.data,
    store.teacherId,
    store.lessonPlanUrl,
    store.classAliases,
    store.pbdSheetUrls,
    store.pbdPjSheetUrls,
    store.lessonMaterials,
  ]);

  // Live metadata from other devices (class list, sheet links, materials).
  // currentClassId stays per-device so phone and board can show different
  // classes; it only moves if the open class was deleted elsewhere.
  useEffect(() => {
    const teacherId = store.teacherId;
    if (!hydrated || !cloudReconciled || !teacherId) return;
    return subscribeMetadata(teacherId, (meta) => {
      if (!meta.classes.length) return;
      const local = storeRef.current;
      // A local metadata change is still waiting on the 1s debounce — keep it.
      if (
        lastSyncedMeta.current !== null &&
        metadataJson(local) !== lastSyncedMeta.current
      ) {
        return;
      }
      const apply = (s: StoreShape): StoreShape =>
        ensureDefaultPjUrls({
          ...s,
          classes: meta.classes,
          currentClassId: meta.classes.some((c) => c.id === s.currentClassId)
            ? s.currentClassId
            : meta.classes[0].id,
          lessonPlanUrl: meta.lessonPlanUrl ?? s.lessonPlanUrl ?? "",
          classAliases: meta.classAliases ?? s.classAliases ?? {},
          pbdSheetUrls: meta.pbdSheetUrls ?? s.pbdSheetUrls ?? {},
          pbdPjSheetUrls: meta.pbdPjSheetUrls ?? s.pbdPjSheetUrls ?? {},
          lessonMaterials: meta.lessonMaterials ?? s.lessonMaterials ?? [],
        });
      const nextJson = metadataJson(apply(local));
      lastSyncedMeta.current = nextJson;
      if (nextJson !== metadataJson(local)) setStore(apply);
    });
  }, [hydrated, cloudReconciled, store.teacherId]);

  // Live data for the open class — marks, attendance and points entered on
  // another device appear here within a second or two, no reload needed.
  useEffect(() => {
    const teacherId = store.teacherId;
    const classId = store.currentClassId;
    if (!hydrated || !cloudReconciled || !teacherId || !classId) return;
    // The first snapshot is just the current cloud state, not a new award.
    let first = true;
    let latest = 0;
    lastBoardCmdId.current = null;
    return subscribeClassState(teacherId, classId, async (raw, archiveCount) => {
      const seq = ++latest;
      // Older points were moved to archive docs (maybe by another device):
      // load them first, or they'd look deleted.
      if (archiveCount > knownArchiveCount(teacherId, classId)) {
        await loadArchives(teacherId, classId);
        if (seq !== latest) return; // a newer snapshot took over
      }
      const isFirst = first;
      first = false;
      const base = withArchives(teacherId, classId, raw as ClassData);
      const local = storeRef.current.data[classId];
      const synced = syncedClass.current[classId];
      // This device's changes the cloud doesn't have yet (still in the
      // debounce, or failed) are re-applied on top of the cloud data, so a
      // snapshot never wipes them — and changes from both devices merge.
      const pending = local && synced ? diffClass(synced, local) : null;
      syncedClass.current[classId] = base;
      const merged = mergeCloudClassData(base, local);
      const next = pending ? applyClassDiff(merged, pending) : merged;

      if (!isFirst && local) {
        const known = new Set(local.behavior.map((b) => b.id));
        const arrived = next.behavior.filter((b) => !known.has(b.id));
        if (arrived.length) {
          setRemoteAwards((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            records: arrived,
          }));
        }
      }
      const envelope = parseBoardCommand(next.boardCommand);
      if (isFirst) {
        lastBoardCmdId.current = envelope?.cmdId ?? null;
      } else if (
        envelope &&
        envelope.cmdId !== lastBoardCmdId.current &&
        envelope.sentBy !== getDeviceId()
      ) {
        lastBoardCmdId.current = envelope.cmdId;
        setRemoteBoardCommand((prev) => ({
          seq: (prev?.seq ?? 0) + 1,
          cmdId: envelope.cmdId,
          command: envelope.command,
        }));
      }
      setStore((s) => ({ ...s, data: { ...s.data, [classId]: next } }));
    });
  }, [hydrated, cloudReconciled, store.teacherId, store.currentClassId]);

  // Sync online/offline indicators
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOnline = () => {
      if (store.teacherId) setSyncStatus("synced");
    };
    const handleOffline = () => {
      if (store.teacherId) setSyncStatus("offline");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [store.teacherId]);

  const cid = store.currentClassId;
  const cur = store.data[cid] ?? emptyClassData();
  const currentClassName =
    store.classes.find((c) => c.id === cid)?.name ?? "";

  // Collision-free avatar per pupil for the current class, rebuilt only when the
  // roster changes. Non-pupil labels (e.g. "Class") fall back to the name-hash.
  const avatarMap = useMemo(
    () => assignClassAvatars(cur.pupils.map((p) => p.name)),
    [cur.pupils]
  );
  const avatarFor = (name: string) => avatarMap.get(name) ?? avatarSrc(name);

  // Update the current class's data slice immutably.
  const updateCur = (fn: (d: ClassData) => ClassData) => {
    setStore((s) => ({
      ...s,
      data: { ...s.data, [s.currentClassId]: fn(s.data[s.currentClassId]) },
    }));
  };

  const publishBoardCommand = (envelope: BoardCommand) => {
    updateCur((d) => ({ ...d, boardCommand: envelope }));
  };

  // ---- classes ----
  const setCurrentClass = (id: string) => {
    // The undo stack holds ids from the class that was current when awarded, so
    // it can't be reversed once a different class is showing — clear it.
    setUndoStack([]);
    setStore((s) => ({ ...s, currentClassId: id }));
  };

  const addClass = (name: string) => {
    const id = generateId();
    setStore((s) => ({
      ...s,
      classes: [...s.classes, { id, name: name.trim() }],
      data: { ...s.data, [id]: emptyClassData() },
      currentClassId: id,
    }));
  };

  const renameClass = (id: string, name: string) =>
    setStore((s) => ({
      ...s,
      classes: s.classes.map((c) => (c.id === id ? { ...c, name } : c)),
    }));

  const removeClass = (id: string) =>
    setStore((s) => {
      if (s.classes.length <= 1) return s; // keep at least one class
      const classes = s.classes.filter((c) => c.id !== id);
      const data = { ...s.data };
      delete data[id];
      const currentClassId =
        s.currentClassId === id ? classes[0].id : s.currentClassId;
      return { classes, data, currentClassId };
    });

  // Restore the official roster (from the namelist) into any empty class.
  const loadSampleData = () =>
    setStore((s) => {
      const data = { ...s.data };
      s.classes.forEach((c) => {
        if ((data[c.id]?.pupils.length ?? 0) === 0 && ROSTERS[c.name]) {
          data[c.id] = rosterClassData(c.name);
        }
      });
      return { ...s, data };
    });

  // Add any roster pupils missing from existing classes (safe for non-empty classes).
  // Returns the store unchanged when every class already matches the namelist, so
  // callers (incl. the post-hydrate auto-sync) can run freely without churn.
  const syncRoster = () =>
    setStore((s) => {
      let changed = false;
      const data = { ...s.data };
      s.classes.forEach((c) => {
        const roster = ROSTERS[c.name];
        if (!roster) return;
        const existing = new Set((data[c.id]?.pupils ?? []).map((p) => p.name.toLowerCase()));
        const toAdd = roster
          .filter((name) => !existing.has(name.toLowerCase()))
          .map((name) => ({ id: generateId(), name }));
        if (toAdd.length) {
          changed = true;
          data[c.id] = { ...data[c.id], pupils: [...(data[c.id]?.pupils ?? []), ...toAdd] };
        }
      });
      return changed ? { ...s, data } : s;
    });

  // After local (+ cloud) data is ready, pull in any namelist pupils that are
  // missing from existing class rosters (e.g. a newly enrolled pupil).
  useEffect(() => {
    if (!hydrated || !cloudReconciled) return;
    // Runs once persisted (localStorage + cloud) data has loaded; it can't be
    // done during render because that data isn't available until then.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    syncRoster();
    // Intentionally omit syncRoster — it's redefined each render; we only want
    // to run once data is ready after a namelist change ships in ROSTERS.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, cloudReconciled]);

  // Keep withdrawn pupils out on every data change, not just once: a cloud
  // snapshot (or a device still on an older build) can bring them back after
  // the first pass. The save effect then pushes the removal to Firestore.
  useEffect(() => {
    if (!hydrated || !cloudReconciled) return;
    // No-op (same state, no re-render) once they're gone, so no cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStore(dropWithdrawn);
  }, [hydrated, cloudReconciled, store.data]);

  // ---- lesson plan (Resources tab) ----
  const setLessonPlanUrl = (url: string) =>
    setStore((s) => ({ ...s, lessonPlanUrl: url }));
  const setLessonPlan = (plan: ParsedPlan | null) =>
    setStore((s) => ({ ...s, lessonPlan: plan }));
  const setClassAlias = (normalizedRaw: string, classId: string) =>
    setStore((s) => ({
      ...s,
      classAliases: { ...(s.classAliases ?? {}), [normalizedRaw]: classId },
    }));

  // ---- PBD Rekod sheet links (per class, BI + PJ) ----
  const setPbdSheetUrl = (url: string) =>
    setStore((s) => ({
      ...s,
      pbdSheetUrls: { ...(s.pbdSheetUrls ?? {}), [s.currentClassId]: url },
    }));

  const setPbdPjSheetUrl = (url: string) =>
    setStore((s) => ({
      ...s,
      pbdPjSheetUrls: { ...(s.pbdPjSheetUrls ?? {}), [s.currentClassId]: url },
    }));

  const getPbdSheetUrl = (classId: string, subject: PbdSubject): string => {
    if (subject === "PJ") {
      const saved = store.pbdPjSheetUrls?.[classId] ?? "";
      if (saved) return saved;
      const className = store.classes.find((c) => c.id === classId)?.name ?? "";
      return DEFAULT_PBD_PJ_BY_CLASS_NAME[className] ?? "";
    }
    return store.pbdSheetUrls?.[classId] ?? "";
  };

  // ---- lesson materials (Resources tab: one-tap Drive/Slides/YouTube links) ----
  const addLessonMaterial = (title: string, url: string) => {
    const t = title.trim();
    const u = url.trim();
    if (!t || !u) return;
    setStore((s) => ({
      ...s,
      lessonMaterials: [
        { id: generateId(), title: t, url: u },
        ...(s.lessonMaterials ?? []),
      ],
    }));
  };

  const removeLessonMaterial = (id: string) =>
    setStore((s) => ({
      ...s,
      lessonMaterials: (s.lessonMaterials ?? []).filter((m) => m.id !== id),
    }));

  // Absentees for a class on a date, from that class's recorded attendance.
  // Returns null when nothing was marked that day, so the plan cell is left
  // untouched rather than overwritten with "0 absent".
  const getAbsenteeInfo = (
    classId: string,
    dateISO: string
  ): AbsenteeInfo | null => {
    const cd = store.data[classId];
    if (!cd) return null;
    const day = cd.attendance[dateISO];
    if (!day || Object.keys(day).length === 0) return null;
    const names: string[] = [];
    for (const p of cd.pupils) {
      if (day[p.id] === "absent") names.push(p.name);
    }
    return { absent: names.length, total: cd.pupils.length, names };
  };

  // A class's pupil roster, from any class (not just the current one) —
  // used when importing a past lesson-plan file, which can cover classes
  // other than whichever one is currently selected.
  const getClassPupils = (classId: string): Pupil[] => store.data[classId]?.pupils ?? [];
  const getClassData = (classId: string): ClassData | undefined => store.data[classId];

  const retryLessonPlanSync = () => setLessonPlanRetryNonce((n) => n + 1);

  // Debounced auto-sync of the lesson-plan Reflection cells to the live
  // Google Sheet, mirroring the Firestore debounce above. Fires whenever the
  // sheet link, class aliases, class list, or any class's data (attendance,
  // most relevantly) changes.
  useEffect(() => {
    if (!hydrated) return;
    const url = store.lessonPlanUrl ?? "";
    const spreadsheetId = parseSpreadsheetId(url);
    // No valid link yet — nothing to sync. (The UI only shows the sync
    // banner once the URL looks valid, so a stale status here is never seen.)
    if (!spreadsheetId) return;
    if (!user) return;

    const classes = store.classes;
    const classAliases = store.classAliases ?? {};
    const data = store.data;
    const previousAttendance = store.lastSyncedAbsentees ?? {};

    const timer = setTimeout(async () => {
      setLessonPlanSyncStatus({ state: "syncing" });
      try {
        const attendance: Record<string, Record<string, AbsenteeInfo>> = {};
        const rosterShortNames: Record<string, string[]> = {};
        for (const c of classes) {
          rosterShortNames[c.id] = (data[c.id]?.pupils ?? []).map((p) =>
            shortenName(p.name)
          );
          for (const tab of WEEKDAY_TABS) {
            const dateISO = currentWeekDateForTab(tab);
            if (!dateISO) continue;
            const day = data[c.id]?.attendance[dateISO];
            if (!day || Object.keys(day).length === 0) continue;
            const names = (data[c.id]?.pupils ?? [])
              .filter((p) => day[p.id] === "absent")
              .map((p) => p.name);
            attendance[c.id] = attendance[c.id] ?? {};
            attendance[c.id][dateISO] = {
              absent: names.length,
              total: data[c.id]?.pupils.length ?? 0,
              names,
            };
          }
        }

        const idToken = await user.getIdToken();
        const res = await fetch("/api/lesson-plan-sheet", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            lessonPlanUrl: url,
            classes,
            classAliases,
            attendance,
            previousAttendance,
            rosterShortNames,
          }),
        });
        const resData = await res.json();
        if (resData.ok) {
          setStore((s) => {
            // Merge per class/date — don't wipe other days' sync cache when
            // this tick only touched some tabs.
            const merged = { ...(s.lastSyncedAbsentees ?? {}) };
            const next = (resData.syncedAbsentees ?? {}) as Record<
              string,
              Record<string, string[]>
            >;
            for (const [classId, dates] of Object.entries(next)) {
              merged[classId] = { ...(merged[classId] ?? {}), ...dates };
            }
            return {
              ...s,
              lessonPlan: {
                sourceUrl: url,
                updatedAt: resData.syncedAt,
                tabNames: resData.tabNames,
                blocks: resData.blocks,
              },
              lastSyncedAbsentees: merged,
            };
          });
          setLessonPlanSyncStatus({
            state: "synced",
            at: resData.syncedAt,
            updatedCount: resData.updatedCount,
          });
        } else {
          setLessonPlanSyncStatus({
            state: "error",
            error: resData.error ?? "sheets-api-error",
            message: resData.message ?? "Sync failed.",
            serviceAccountEmail: resData.serviceAccountEmail,
          });
        }
      } catch {
        setLessonPlanSyncStatus({
          state: "error",
          error: "network",
          message: "Could not reach the server.",
        });
      }
    }, 1000); // 1-second debounce, matching the Firestore sync above.

    return () => clearTimeout(timer);
  }, [
    hydrated,
    store.lessonPlanUrl,
    store.classAliases,
    store.classes,
    store.data,
    user,
    lessonPlanRetryNonce,
  ]);

  // ---- pupils ----
  const addPupils = (names: string[]) =>
    updateCur((d) => {
      const existing = new Set(d.pupils.map((p) => p.name.toLowerCase()));
      const toAdd = names
        .map((n) => n.trim())
        .filter((n) => n.length > 0 && !existing.has(n.toLowerCase()))
        .map((name) => ({ id: generateId(), name }));
      return toAdd.length ? { ...d, pupils: [...d.pupils, ...toAdd] } : d;
    });

  const removePupil = (pupilId: string) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.filter((p) => p.id !== pupilId),
      watchList: (d.watchList ?? []).filter((id) => id !== pupilId),
    }));

  const updatePupilNotes = (pupilId: string, notes: string) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.map((p) => (p.id === pupilId ? { ...p, notes } : p)),
    }));

  // ---- pets (Pets tab) ----
  // Record that a pupil has earned a locked species (see PET_SPECIES.locked and
  // components/ui/SpeciesUnlockModal). Kept on the pupil rather than inside
  // `pet`, so resetting or switching a pet never takes the reward back.
  const unlockSpecies = (pupilId: string, species: string) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.map((p) =>
        p.id === pupilId && !(p.unlockedSpecies ?? []).includes(species)
          ? { ...p, unlockedSpecies: [...(p.unlockedSpecies ?? []), species] }
          : p
      ),
    }));

  // Set (or switch) a pupil's pet species, preserving any custom name/accessories.
  const setPupilPet = (pupilId: string, species: string) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.map((p) =>
        p.id === pupilId ? { ...p, pet: { ...(p.pet ?? {}), species } } : p
      ),
    }));

  // Remember that this pet's current evolution stage has been celebrated, so the
  // ceremony fires once per hatch rather than every time the Pets tab opens.
  const markPetStageSeen = (pupilId: string, stageId: string) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.map((p) =>
        p.id === pupilId && p.pet && p.pet.seenStage !== stageId
          ? { ...p, pet: { ...p.pet, seenStage: stageId } }
          : p
      ),
    }));

  // Set the backdrop for a pupil's pet. Ignored until they have a pet.
  const setPupilPetScene = (pupilId: string, sceneId: string) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.map((p) =>
        p.id === pupilId && p.pet ? { ...p, pet: { ...p.pet, scene: sceneId } } : p
      ),
    }));

  // Wear or take off the super suit. Ignored until the pupil has a pet.
  const setPupilPetSuitOn = (pupilId: string, on: boolean) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.map((p) =>
        p.id === pupilId && p.pet ? { ...p, pet: { ...p.pet, suitOn: on } } : p
      ),
    }));

  // Rename a pupil's pet. Ignored until the pupil has chosen a species.
  const setPupilPetName = (pupilId: string, name: string) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.map((p) =>
        p.id === pupilId && p.pet
          ? { ...p, pet: { ...p.pet, name: name.trim() } }
          : p
      ),
    }));

  // Clear species/name so the pupil returns to "Choose a pet". EXP is unchanged
  // (still derived from positive behaviour points).
  const clearPupilPet = (pupilId: string) =>
    updateCur((d) => ({
      ...d,
      pupils: d.pupils.map((p) => {
        if (p.id !== pupilId || !p.pet) return p;
        const { pet: _pet, ...rest } = p;
        return rest;
      }),
    }));

  // ---- behavior watch list (monitor) ----
  const addToWatch = (pupilId: string) =>
    updateCur((d) => {
      const list = d.watchList ?? [];
      return list.includes(pupilId) ? d : { ...d, watchList: [...list, pupilId] };
    });

  const removeFromWatch = (pupilId: string) =>
    updateCur((d) => ({
      ...d,
      watchList: (d.watchList ?? []).filter((id) => id !== pupilId),
    }));

  // ---- homework reminders (class-wide) ----
  const addHomeworkReminder = (type: string, info: string) => {
    if (!type.trim()) return;
    updateCur((d) => ({
      ...d,
      homeworkReminders: [
        {
          id: generateId(),
          type: type.trim(),
          info: info.trim(),
          createdDate: todayISO(),
        },
        ...(d.homeworkReminders ?? []),
      ],
    }));
  };

  const removeHomeworkReminder = (id: string) =>
    updateCur((d) => ({
      ...d,
      homeworkReminders: (d.homeworkReminders ?? []).filter((h) => h.id !== id),
    }));

  // ---- next spelling / dictation ----
  const setNextSpelling = (
    date: string,
    type: "Spelling" | "Dictation",
    number: string
  ) => {
    if (!date || !number.trim()) return;
    updateCur((d) => ({
      ...d,
      nextSpelling: { date, type, number: number.trim() },
    }));
  };

  const clearNextSpelling = () =>
    updateCur((d) => ({
      ...d,
      nextSpelling: null,
    }));

  // ---- calendar events ----
  const addCalendarEvent = (date: string, title: string, note: string) => {
    if (!date || !title.trim()) return;
    updateCur((d) => ({
      ...d,
      calendarEvents: [
        ...(d.calendarEvents ?? []),
        { id: generateId(), date, title: title.trim(), note: note.trim() },
      ],
    }));
  };

  const updateCalendarEvent = (
    id: string,
    fields: { date?: string; title?: string; note?: string }
  ) =>
    updateCur((d) => ({
      ...d,
      calendarEvents: (d.calendarEvents ?? []).map((ev) =>
        ev.id === id
          ? {
              ...ev,
              ...(fields.date ? { date: fields.date } : {}),
              ...(fields.title !== undefined
                ? { title: fields.title.trim() }
                : {}),
              ...(fields.note !== undefined
                ? { note: fields.note.trim() }
                : {}),
            }
          : ev
      ),
    }));

  const removeCalendarEvent = (id: string) =>
    updateCur((d) => ({
      ...d,
      calendarEvents: (d.calendarEvents ?? []).filter((ev) => ev.id !== id),
    }));

  // ---- assignments ----
  const addAssignment = (date: string, title: string) => {
    if (!date || !title.trim()) return;
    updateCur((d) => ({
      ...d,
      assignments: [...d.assignments, { id: generateId(), date, title: title.trim() }],
    }));
  };

  const removeAssignment = (assignmentId: string) =>
    updateCur((d) => {
      const submissions = { ...d.submissions };
      delete submissions[assignmentId];
      return {
        ...d,
        assignments: d.assignments.filter((a) => a.id !== assignmentId),
        submissions,
      };
    });

  // ---- submissions ----
  const toggleSubmission = (assignmentId: string, pupilId: string) =>
    updateCur((d) => {
      const subs = d.submissions[assignmentId] || {};
      return {
        ...d,
        submissions: {
          ...d.submissions,
          [assignmentId]: { ...subs, [pupilId]: !subs[pupilId] },
        },
      };
    });

  const toggleAllForAssignment = (assignmentId: string) =>
    updateCur((d) => {
      const subs = d.submissions[assignmentId] || {};
      const allChecked =
        d.pupils.length > 0 && d.pupils.every((p) => !!subs[p.id]);
      const next = { ...subs };
      d.pupils.forEach((p) => (next[p.id] = !allChecked));
      return { ...d, submissions: { ...d.submissions, [assignmentId]: next } };
    });

  // ---- attendance ----
  const setAttendance = (
    date: string,
    pupilId: string,
    status: AttendanceStatus
  ) =>
    updateCur((d) => ({
      ...d,
      attendance: {
        ...d.attendance,
        [date]: { ...(d.attendance[date] || {}), [pupilId]: status },
      },
    }));

  const markAllPresent = (date: string) =>
    updateCur((d) => {
      const day = { ...(d.attendance[date] || {}) };
      d.pupils.forEach((p) => (day[p.id] = "present"));
      return { ...d, attendance: { ...d.attendance, [date]: day } };
    });

  const unmarkAll = (date: string) =>
    updateCur((d) => ({
      ...d,
      attendance: { ...d.attendance, [date]: {} },
    }));

  // ---- behavior ----
  // A short, human label for the Undo button tooltip.
  const undoLabel = (type: BehaviorType, points: number, count: number) => {
    const sign = type === "positive" ? "+" : "−";
    const mag = Math.abs(points);
    return count > 1
      ? `${sign}${mag} for ${count} pupils`
      : `${sign}${mag} points`;
  };
  const pushUndo = (action: UndoAction) =>
    setUndoStack((st) => [...st, action].slice(-20));

  // Tell the other signed-in devices at once that points were given, so the
  // board can cheer before the points themselves sync.
  //
  // Sent as boardCommand on the open class doc — the live listener that
  // reliably reaches the board (the dedicated _remote doc did not, which is
  // why class control moved here; awards sent only on _remote reached the
  // board 5–10 s late via the full points sync). The _remote/metadata copies
  // share the cmdId, so the board still cheers once.
  const announceAward = (
    type: BehaviorType,
    points: number,
    pupilIds: string[],
    recordIds: string[]
  ) => {
    urgentSync.current = true;
    // The signed-in account is known at once; teacherId only after the first
    // cloud load, so use the account so the board cheers from the first tap.
    const teacherId = store.teacherId ?? user?.uid;
    if (!teacherId) return;
    const classId = store.currentClassId;
    const command: RemoteCommand = {
      type: "award",
      classId,
      kind: type === "positive" ? "pos" : "neg",
      points: Math.abs(points),
      pupilIds,
      recordIds,
    };
    const deviceId = getDeviceId();
    const envelope: BoardCommand = {
      cmdId: Math.random().toString(36).slice(2),
      sentBy: deviceId,
      command,
      at: Date.now(),
    };
    // Local copy too, so the next points save doesn't diff it back out.
    publishBoardCommand(envelope);
    writeBoardCommand(teacherId, classId, envelope).catch((err) =>
      console.warn("Award announce (class doc) failed:", err)
    );
    sendRemoteCommand(
      teacherId,
      deviceId,
      command as unknown as Record<string, unknown>,
      envelope.cmdId
    ).catch((err) => console.warn("Award announce failed:", err));
  };

  const addBehavior = (
    pupilId: string,
    type: BehaviorType,
    points: number,
    note: string
  ) => {
    const id = generateId();
    updateCur((d) => ({
      ...d,
      behavior: [
        {
          id,
          pupilId,
          date: todayISO(),
          type,
          points,
          note: note.trim(),
          at: Date.now(),
        },
        ...d.behavior,
      ],
    }));
    pushUndo({ kind: "behavior", ids: [id], label: undoLabel(type, points, 1) });
    announceAward(type, points, [pupilId], [id]);
  };

  const addBehaviorToMany = (
    pupilIds: string[],
    type: BehaviorType,
    points: number,
    note: string
  ) => {
    if (pupilIds.length === 0) return;
    const date = todayISO();
    const trimmed = note.trim();
    const at = Date.now();
    const recs = pupilIds.map((pupilId) => ({
      id: generateId(),
      pupilId,
      date,
      type,
      points,
      note: trimmed,
      at,
    }));
    updateCur((d) => ({ ...d, behavior: [...recs, ...d.behavior] }));
    pushUndo({
      kind: "behavior",
      ids: recs.map((r) => r.id),
      label: undoLabel(type, points, recs.length),
    });
    announceAward(type, points, pupilIds, recs.map((r) => r.id));
  };

  const removeBehavior = (id: string) =>
    updateCur((d) => ({ ...d, behavior: d.behavior.filter((b) => b.id !== id) }));

  const updateBehavior = (
    id: string,
    patch: { type?: BehaviorType; points?: number; note?: string }
  ) =>
    updateCur((d) => ({
      ...d,
      behavior: d.behavior.map((b) =>
        b.id === id
          ? {
              ...b,
              ...patch,
              note: patch.note !== undefined ? patch.note.trim() : b.note,
            }
          : b
      ),
    }));

  // Reverse the most recent award (single, batch, or badge) in one tap.
  const undoLast = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    updateCur((d) =>
      last.kind === "behavior"
        ? { ...d, behavior: d.behavior.filter((b) => !last.ids.includes(b.id)) }
        : { ...d, badges: (d.badges ?? []).filter((b) => !last.ids.includes(b.id)) }
    );
    setUndoStack((st) => st.slice(0, -1));
  };
  const lastUndoLabel = undoStack.length
    ? undoStack[undoStack.length - 1].label
    : null;

  // ---- badges (Students tab) ----
  const awardBadge = (pupilId: string, badgeId: string, note: string) => {
    if (!pupilId || !badgeId) return;
    const id = generateId();
    updateCur((d) => ({
      ...d,
      badges: [
        { id, pupilId, badgeId, date: todayISO(), note: note.trim() },
        ...(d.badges ?? []),
      ],
    }));
    pushUndo({ kind: "badge", ids: [id], label: "badge" });
  };

  const removeBadge = (id: string) =>
    updateCur((d) => ({
      ...d,
      badges: (d.badges ?? []).filter((b) => b.id !== id),
    }));

  // ---- remedial activity scores (Remedial tab) ----
  const addRemedialScore = (
    pupilName: string,
    activityId: string,
    activityTitle: string,
    score: number
  ) => {
    if (!pupilName || !activityId) return;
    updateCur((d) => ({
      ...d,
      remedialScores: [
        {
          id: generateId(),
          pupilName,
          activityId,
          activityTitle,
          score,
          playedAt: new Date().toISOString(),
        },
        ...(d.remedialScores ?? []),
      ],
    }));
  };

  const updateRemedialScore = (id: string, score: number) =>
    updateCur((d) => ({
      ...d,
      remedialScores: (d.remedialScores ?? []).map((r) =>
        r.id === id ? { ...r, score } : r
      ),
    }));

  const removeRemedialScore = (id: string) =>
    updateCur((d) => ({
      ...d,
      remedialScores: (d.remedialScores ?? []).filter((r) => r.id !== id),
    }));

  // ---- derived ----
  const getPupilScore = (pupilId: string) => {
    if (cur.assignments.length === 0) return { score: 0, total: 0 };
    const score = cur.assignments.filter(
      (a) => !!cur.submissions[a.id]?.[pupilId]
    ).length;
    return { score, total: cur.assignments.length };
  };

  // All-time performance score: base 80, ±2 per behavior entry. Homework is
  // tracked separately and does not affect the score.
  const getPerformanceScore = (pupilId: string) => {
    const recs = cur.behavior.filter((b) => b.pupilId === pupilId);
    const positives = recs.filter((b) => b.type === "positive").length;
    const negatives = recs.filter((b) => b.type === "negative").length;
    const score =
      PERFORMANCE_BASE + recs.reduce((sum, b) => sum + behaviorDelta(b), 0);
    return { score, positives, negatives };
  };

  // Pet EXP = sum of the pupil's positive-behaviour point magnitudes. Mirrors the
  // "points feed growth" idea: award points as usual and the pet levels up.
  const getPupilExp = (pupilId: string) =>
    cur.behavior
      .filter((b) => b.pupilId === pupilId && b.type === "positive")
      .reduce((sum, b) => sum + Math.abs(b.points ?? 0), 0);

  // ---- pet superpowers (Pets tab) ----
  // Spending is deliberately kept off the levelling track: getPupilExp above
  // still counts every positive mark ever earned, so buying a power can never
  // drop a pet a stage or send it back to being an egg. Only this balance moves.
  //
  // Unlike the level, the balance is the NET mark total — negatives included —
  // so poor behaviour costs buying power. It is always recoverable: earning
  // positives lifts the balance straight back up, and it never goes below zero.
  const getPupilBalance = (pupilId: string) => {
    const earned = cur.behavior
      .filter((b) => b.pupilId === pupilId)
      .reduce((sum, b) => sum + behaviorDelta(b), 0);
    const spent = (cur.petPurchases ?? [])
      .filter((p) => p.pupilId === pupilId)
      .reduce((sum, p) => sum + Math.max(0, p.cost), 0);
    return Math.max(0, earned - spent);
  };

  const getPupilPowers = (pupilId: string) =>
    [...new Set(
      (cur.petPurchases ?? [])
        .filter((p) => p.pupilId === pupilId)
        .map((p) => p.powerId)
    )];

  const buyPetPower = (pupilId: string, powerId: string, cost: number) => {
    const owned = getPupilPowers(pupilId);
    if (owned.includes(powerId)) return false;
    if (getPupilBalance(pupilId) < cost) return false;
    updateCur((d) => ({
      ...d,
      petPurchases: [
        { id: generateId(), pupilId, powerId, cost, date: todayISO() },
        ...(d.petPurchases ?? []),
      ],
    }));
    return true;
  };

  const refundPetPower = (purchaseId: string) =>
    updateCur((d) => ({
      ...d,
      petPurchases: (d.petPurchases ?? []).filter((p) => p.id !== purchaseId),
    }));

  const exportToCSV = () => {
    if (cur.pupils.length === 0) {
      alert("No data to export.");
      return;
    }
    const headers = [
      "Pupil Name",
      ...cur.assignments.map((a) => `${a.title} (${a.date})`),
      "Total Score",
    ];
    const rows = [headers.map((h) => `"${h}"`).join(",")];
    cur.pupils.forEach((pupil) => {
      const { score, total } = getPupilScore(pupil.id);
      rows.push(
        [
          `"${pupil.name}"`,
          ...cur.assignments.map((a) =>
            cur.submissions[a.id]?.[pupil.id] ? '"Checked"' : '"-"'
          ),
          `"${score}/${total}"`,
        ].join(",")
      );
    });
    const blob = new Blob([rows.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      `ClassTrack_${currentClassName || "Class"}_${todayISO()}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Export Mon–Fri attendance for ALL classes in one workbook. Reads the full
  // multi-class store (not just the current slice), so it lives here.
  const exportWeeklyAttendance = (weekDateISO: string) => {
    const hasPupils = store.classes.some(
      (c) => (store.data[c.id]?.pupils.length ?? 0) > 0
    );
    if (!hasPupils) {
      alert("No pupils to export.");
      return;
    }
    exportWeeklyAttendanceWorkbook(store.classes, store.data, weekDateISO).catch(
      (err) => {
        console.error("Weekly attendance export failed:", err);
        alert("Could not generate the attendance file.");
      }
    );
  };

  const enableSync = async (key: string): Promise<boolean> => {
    const cleanKey = key.trim().toUpperCase();
    if (!cleanKey) return false;
    
    setSyncStatus("saving");
    try {
      const cloudData = await loadFullStore(cleanKey);
      if (cloudData) {
        syncedClass.current = { ...cloudData.data };
        setStore((s) =>
          ensureDefaultPjUrls({
            ...s,
            classes: cloudData.classes,
            currentClassId: cloudData.currentClassId,
            data: cloudData.data,
            teacherId: cleanKey,
            lessonPlanUrl: cloudData.lessonPlanUrl ?? s.lessonPlanUrl ?? "",
            classAliases: cloudData.classAliases ?? s.classAliases ?? {},
            pbdSheetUrls: cloudData.pbdSheetUrls ?? s.pbdSheetUrls ?? {},
            pbdPjSheetUrls: cloudData.pbdPjSheetUrls ?? s.pbdPjSheetUrls ?? {},
            lessonMaterials:
              cloudData.lessonMaterials ?? s.lessonMaterials ?? [],
          })
        );
      } else {
        await saveMetadata(
          cleanKey,
          store.classes,
          store.currentClassId,
          store.lessonPlanUrl,
          store.classAliases,
          store.pbdSheetUrls,
          store.lessonMaterials,
          store.pbdPjSheetUrls
        );
        for (const c of store.classes) {
          const classData = store.data[c.id];
          if (classData) {
            await seedClass(cleanKey, c.id, classData);
            syncedClass.current[c.id] = classData;
          }
        }
        setStore((s) => ({ ...s, teacherId: cleanKey }));
      }
      setSyncStatus("synced");
      return true;
    } catch (err) {
      console.error("Failed to enable sync:", err);
      setSyncStatus("error");
      return false;
    }
  };

  const disableSync = () => {
    setStore((s) => ({ ...s, teacherId: null }));
    setSyncStatus("synced");
  };

  const saveToCloud = async () => {
    if (!store.teacherId) return;
    setSyncStatus("saving");
    try {
      const teacherId = store.teacherId;
      const currentClassId = store.currentClassId;
      const curData = store.data[currentClassId];
      const classes = store.classes;

      if (curData) {
        const prev = syncedClass.current[currentClassId];
        await writeClassChanges(teacherId, currentClassId, prev, curData);
        syncedClass.current[currentClassId] = curData;
      }
      await saveMetadata(
        teacherId,
        classes,
        currentClassId,
        store.lessonPlanUrl,
        store.classAliases,
        store.pbdSheetUrls,
        store.lessonMaterials,
        store.pbdPjSheetUrls
      );
      setSyncStatus("synced");
    } catch (err) {
      console.error("Manual cloud save failed:", err);
      setSyncStatus("error");
    }
  };

  const createSnapshot = async (name: string) => {
    if (!store.teacherId) return;
    const currentClassId = store.currentClassId;
    const currentClass = store.classes.find((c) => c.id === currentClassId);
    const className = currentClass ? currentClass.name : "Class";
    const curData = store.data[currentClassId];
    if (!curData) return;

    await saveHistoryRecord(
      store.teacherId,
      currentClassId,
      className,
      name,
      curData
    );
  };

  const getSnapshots = async () => {
    if (!store.teacherId) return [];
    try {
      return (await fetchHistoryRecords(store.teacherId)) as SnapshotRecord[];
    } catch (err) {
      console.error("Error fetching snapshots:", err);
      return [];
    }
  };

  const restoreSnapshot = async (snapshot: SnapshotRecord) => {
    const currentClassId = store.currentClassId;
    setStore((s) => {
      const nextData = { ...s.data };
      nextData[currentClassId] = {
        pupils: snapshot.pupils || [],
        assignments: snapshot.assignments || [],
        submissions: snapshot.submissions || {},
        attendance: snapshot.attendance || {},
        behavior: snapshot.behavior || [],
        watchList: snapshot.watchList || [],
        homeworkReminders: snapshot.homeworkReminders || [],
        nextSpelling: snapshot.nextSpelling ?? null,
        calendarEvents: snapshot.calendarEvents || [],
        badges: snapshot.badges || [],
        petPurchases: snapshot.petPurchases || [],
        remedialScores: snapshot.remedialScores || [],
      };
      return {
        ...s,
        data: nextData,
      };
    });
  };

  const deleteSnapshot = async (historyId: string) => {
    await deleteHistoryRecord(historyId);
  };

  const value: TrackerContextValue = {
    hydrated,
    cloudReconciled,
    teacherId: store.teacherId || null,
    syncStatus,
    classes: store.classes,
    currentClassId: cid,
    currentClassName,
    setCurrentClass,
    addClass,
    renameClass,
    removeClass,
    loadSampleData,
    syncRoster,
    lessonPlanUrl: store.lessonPlanUrl ?? "",
    lessonPlan: store.lessonPlan ?? null,
    classAliases: store.classAliases ?? {},
    setLessonPlanUrl,
    setLessonPlan,
    setClassAlias,
    getAbsenteeInfo,
    getClassPupils,
    getClassData,
    lessonPlanSyncStatus,
    retryLessonPlanSync,
    pbdSheetUrl: store.pbdSheetUrls?.[cid] ?? "",
    setPbdSheetUrl,
    pbdPjSheetUrl: getPbdSheetUrl(cid, "PJ"),
    setPbdPjSheetUrl,
    pbdSheetUrls: store.pbdSheetUrls ?? {},
    pbdPjSheetUrls: store.pbdPjSheetUrls ?? {},
    getPbdSheetUrl,
    lessonMaterials: store.lessonMaterials ?? [],
    addLessonMaterial,
    removeLessonMaterial,
    pupils: cur.pupils,
    assignments: cur.assignments,
    submissions: cur.submissions,
    attendance: cur.attendance,
    behavior: cur.behavior,
    watchList: cur.watchList ?? [],
    homeworkReminders: cur.homeworkReminders ?? [],
    nextSpelling: cur.nextSpelling ?? null,
    calendarEvents: cur.calendarEvents ?? [],
    badges: cur.badges ?? [],
    petPurchases: cur.petPurchases ?? [],
    remedialScores: cur.remedialScores ?? [],
    avatarFor,
    addPupils,
    removePupil,
    updatePupilNotes,
    setPupilPet,
    unlockSpecies,
    setPupilPetName,
    markPetStageSeen,
    setPupilPetScene,
    setPupilPetSuitOn,
    clearPupilPet,
    getPupilExp,
    getPupilBalance,
    getPupilPowers,
    buyPetPower,
    refundPetPower,
    addToWatch,
    removeFromWatch,
    addHomeworkReminder,
    removeHomeworkReminder,
    setNextSpelling,
    clearNextSpelling,
    addCalendarEvent,
    updateCalendarEvent,
    removeCalendarEvent,
    addAssignment,
    removeAssignment,
    toggleSubmission,
    toggleAllForAssignment,
    setAttendance,
    markAllPresent,
    unmarkAll,
    addBehavior,
    addBehaviorToMany,
    removeBehavior,
    updateBehavior,
    awardBadge,
    removeBadge,
    addRemedialScore,
    updateRemedialScore,
    removeRemedialScore,
    undoLast,
    lastUndoLabel,
    getPupilScore,
    getPerformanceScore,
    exportToCSV,
    exportWeeklyAttendance,
    enableSync,
    disableSync,
    saveToCloud,
    createSnapshot,
    getSnapshots,
    restoreSnapshot,
    deleteSnapshot,
    remoteAwards,
    remoteBoardCommand,
    publishBoardCommand,
  };

  return (
    <TrackerContext.Provider value={value}>{children}</TrackerContext.Provider>
  );
}

export function useTracker() {
  const ctx = useContext(TrackerContext);
  if (!ctx) throw new Error("useTracker must be used within TrackerProvider");
  return ctx;
}
