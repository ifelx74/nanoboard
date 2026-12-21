import { liveQuery } from "dexie";
import { db as appDb, type NanoboardDB } from "@/lib/db/db";
import {
  useHarnessSyncStore,
  type HarnessSyncStore,
} from "@/store/harness-sync";
import {
  clearStoredHarnessFolder,
  loadStoredHarnessFolder,
  saveStoredHarnessFolder,
  type HarnessSyncFolderHandle,
} from "@/lib/db/harness-sync-store";
import {
  createHarnessSnapshotDocument,
  readHarnessSnapshotFingerprint,
} from "./snapshot";
import { writeHarnessSnapshot } from "./writer";

/** Debounce window before a change triggers a snapshot rewrite. */
const SYNC_DEBOUNCE_MS = 1500;

/** Folder-picker surface; injectable in `chooseHarnessFolder` for tests. */
export type HarnessDirectoryPicker = (options?: {
  mode?: "read" | "readwrite";
}) => Promise<HarnessSyncFolderHandle>;

interface DirectoryPickerWindow {
  showDirectoryPicker?: HarnessDirectoryPicker;
}

function directoryPickerWindow(): DirectoryPickerWindow | undefined {
  if (typeof window === "undefined") return undefined;
  return window as unknown as DirectoryPickerWindow;
}

/** Whether this browser exposes the folder-picker API. */
export function isHarnessSyncSupported(): boolean {
  return typeof directoryPickerWindow()?.showDirectoryPicker === "function";
}

let initialized = false;
let activeDb: NanoboardDB = appDb;
let currentHandle: HarnessSyncFolderHandle | null = null;
let unsubscribe: (() => void) | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let observedFingerprint: string | null = null;
let syncInFlight = false;
let syncPending = false;
/**
 * Epoch guard: bumped whenever observing stops (disconnect, reconnect,
 * choose, permission loss). A sync captures the epoch at start and aborts
 * before writing — and never touches state afterwards — when it has moved.
 */
let generation = 0;

function setState(patch: Partial<HarnessSyncStore>): void {
  useHarnessSyncStore.setState(patch);
}

function errorMessageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function isAbortError(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    (cause as { name?: unknown }).name === "AbortError"
  );
}

/**
 * Write failures caused by lost folder permission must surface as
 * needs-permission (so the card offers Reconnect), never a stranded error.
 */
function isPermissionError(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const name = (cause as { name?: unknown }).name;
  return (
    name === "NotAllowedError" ||
    name === "SecurityError" ||
    name === "InvalidStateError"
  );
}

async function queryFolderPermission(
  handle: HarnessSyncFolderHandle,
): Promise<PermissionState> {
  if (typeof handle.queryPermission !== "function") return "prompt";
  try {
    return await handle.queryPermission({ mode: "readwrite" });
  } catch {
    return "prompt";
  }
}

/** Write one snapshot from the connected folder; no-op when disconnected. */
export async function syncHarnessSnapshotNow(): Promise<void> {
  if (!currentHandle) return;
  // A forced sync supersedes any debounced write still pending.
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (syncInFlight) {
    syncPending = true;
    return;
  }
  syncInFlight = true;
  const handle = currentHandle;
  const capturedGeneration = generation;
  const isStale = () =>
    capturedGeneration !== generation || currentHandle !== handle;
  setState({ status: "syncing", errorMessage: null });
  try {
    const fingerprintBefore = await readHarnessSnapshotFingerprint(activeDb);
    if (isStale()) return;
    const document = await createHarnessSnapshotDocument(activeDb);
    if (isStale()) return;
    await writeHarnessSnapshot(handle, document, { isStale });
    if (isStale()) return;
    const fingerprintAfter = await readHarnessSnapshotFingerprint(activeDb);
    if (isStale()) return;
    observedFingerprint = fingerprintAfter;
    if (fingerprintAfter !== fingerprintBefore) syncPending = true;
    setState({
      status: "connected",
      lastSyncedAt: Date.now(),
      errorMessage: null,
    });
  } catch (cause) {
    if (!isStale()) {
      if (isPermissionError(cause)) {
        syncPending = false;
        stopObserving();
        setState({ status: "needs-permission", errorMessage: null });
      } else {
        setState({ status: "error", errorMessage: errorMessageOf(cause) });
      }
    }
  } finally {
    syncInFlight = false;
    if (syncPending) {
      syncPending = false;
      void syncHarnessSnapshotNow();
    }
  }
}

function scheduleSync(): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  setState({ status: "syncing", errorMessage: null });
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void syncHarnessSnapshotNow();
  }, SYNC_DEBOUNCE_MS);
}

function stopObserving(): void {
  // Invalidates any in-flight sync (see `generation` above).
  generation++;
  unsubscribe?.();
  unsubscribe = null;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

/**
 * Activate a permitted handle: stop any previous observation, write a fresh
 * snapshot immediately, then resume observing. The one stop→sync→observe
 * sequence shared by init, choose, and reconnect.
 */
async function activateHandle(handle: HarnessSyncFolderHandle): Promise<void> {
  stopObserving();
  const activatedGeneration = generation;
  observedFingerprint = null;
  currentHandle = handle;
  await syncHarnessSnapshotNow();
  // A permission failure or disconnect during the sync bumps the generation
  // (via stopObserving); observing must not restart in that case.
  if (currentHandle && generation === activatedGeneration) startObserving();
}

function startObserving(): void {
  stopObserving();
  const subscription = liveQuery(() =>
    readHarnessSnapshotFingerprint(activeDb),
  ).subscribe({
    next: (fingerprint) => {
      if (observedFingerprint === null) {
        observedFingerprint = fingerprint;
        return;
      }
      if (fingerprint === observedFingerprint) return;
      observedFingerprint = fingerprint;
      scheduleSync();
    },
    error: (cause) => {
      setState({ status: "error", errorMessage: errorMessageOf(cause) });
    },
  });
  unsubscribe = () => subscription.unsubscribe();
}

/**
 * Initialize sync once at app start: inert when no folder is connected;
 * when one is stored, query permission — granted syncs immediately and
 * observes, prompt/denied waits in the needs-permission state.
 */
export async function initHarnessSync(
  database: NanoboardDB = appDb,
): Promise<void> {
  if (initialized) return;
  initialized = true;
  activeDb = database;

  let stored: Awaited<ReturnType<typeof loadStoredHarnessFolder>>;
  try {
    stored = await loadStoredHarnessFolder();
  } catch {
    return;
  }
  if (!stored) return;

  const folderName = stored.handle.name || stored.folderName;
  setState({ folderName });

  const permission = await queryFolderPermission(stored.handle);
  if (permission !== "granted") {
    setState({ status: "needs-permission" });
    return;
  }

  await activateHandle(stored.handle);
}

/**
 * Pick a folder, remember its handle, write the first snapshot, and start
 * observing. Cancelling the picker changes nothing.
 */
export async function chooseHarnessFolder(
  database: NanoboardDB = appDb,
  picker?: HarnessDirectoryPicker,
): Promise<boolean> {
  const showDirectoryPicker =
    picker ?? directoryPickerWindow()?.showDirectoryPicker;
  if (typeof showDirectoryPicker !== "function") return false;
  activeDb = database;

  let handle: HarnessSyncFolderHandle;
  try {
    handle = await showDirectoryPicker({ mode: "readwrite" });
  } catch (cause) {
    if (isAbortError(cause)) return false;
    setState({ status: "error", errorMessage: errorMessageOf(cause) });
    return false;
  }

  try {
    await saveStoredHarnessFolder(handle);
  } catch (cause) {
    setState({ status: "error", errorMessage: errorMessageOf(cause) });
    return false;
  }

  setState({ folderName: handle.name, errorMessage: null });
  await activateHandle(handle);
  return true;
}

/**
 * Reconnect to the previously chosen folder: load its persisted handle when
 * needed (a supplied handle skips the load — the test seam), request
 * readwrite permission from the caller's user gesture, and on grant write a
 * fresh snapshot immediately and resume observing. On denial — or when the
 * request itself fails — stay in the needs-permission state and write
 * nothing; there are no silent retries. Returns whether permission was
 * granted.
 */
export async function reconnectHarnessSync(
  database: NanoboardDB = appDb,
  suppliedHandle?: HarnessSyncFolderHandle,
): Promise<boolean> {
  activeDb = database;

  let handle: HarnessSyncFolderHandle | null = suppliedHandle ?? currentHandle;
  if (!handle) {
    let stored: Awaited<ReturnType<typeof loadStoredHarnessFolder>>;
    try {
      stored = await loadStoredHarnessFolder();
    } catch {
      return false;
    }
    if (!stored) return false;
    handle = stored.handle;
  }

  setState({
    folderName: handle.name,
    errorMessage: null,
  });

  if (typeof handle.requestPermission !== "function") {
    stopObserving();
    currentHandle = null;
    setState({ status: "needs-permission" });
    return false;
  }

  let permission: PermissionState;
  try {
    permission = await handle.requestPermission({ mode: "readwrite" });
  } catch {
    stopObserving();
    currentHandle = null;
    setState({ status: "needs-permission" });
    return false;
  }

  if (permission !== "granted") {
    stopObserving();
    currentHandle = null;
    setState({ status: "needs-permission" });
    return false;
  }

  await activateHandle(handle);
  return true;
}

/** Forget the chosen folder, stop observing, and reset to disconnected. */
export async function disconnectHarnessSync(): Promise<void> {
  stopObserving();
  currentHandle = null;
  observedFingerprint = null;
  syncPending = false;
  try {
    await clearStoredHarnessFolder();
  } catch {
    // Forgetting failed in storage; in-memory state still disconnects.
  }
  setState({
    status: "disconnected",
    folderName: null,
    lastSyncedAt: null,
    errorMessage: null,
  });
}
