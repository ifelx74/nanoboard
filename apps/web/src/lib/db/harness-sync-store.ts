import Dexie, { type Table } from "dexie";
import type { HarnessDirectoryHandleLike } from "@/lib/harness-sync/writer";

/**
 * The picked folder handle, extended with the File System Access permission
 * surface. Real `FileSystemDirectoryHandle`s satisfy this shape.
 */
export interface HarnessSyncFolderHandle extends HarnessDirectoryHandleLike {
  readonly name: string;
  queryPermission(descriptor?: {
    mode?: "read" | "readwrite";
  }): Promise<PermissionState>;
  requestPermission(descriptor?: {
    mode?: "read" | "readwrite";
  }): Promise<PermissionState>;
}

export interface StoredHarnessFolder {
  id: "folder";
  handle: HarnessSyncFolderHandle;
  folderName: string;
}

/**
 * Persistence home for the chosen folder handle (ADR-0001: all persistence
 * goes through `src/lib/db/`). A separate small IndexedDB — structured-clone
 * storage for the handle, deliberately apart from the app database, which
 * the harness snapshot never writes. No schema change to `NanoboardDB`.
 *
 * Instantiable with a database name (defaulting to production) so tests get
 * isolated instances, mirroring `createTestDb()` in `test-db.ts`.
 */
export class HarnessSyncHandleStore extends Dexie {
  settings!: Table<StoredHarnessFolder, string>;

  constructor(name = "nanoboard-harness-sync") {
    super(name);
    this.version(1).stores({ settings: "&id" });
  }

  async load(): Promise<StoredHarnessFolder | null> {
    const stored = await this.settings.get("folder");
    return stored ?? null;
  }

  async save(handle: HarnessSyncFolderHandle): Promise<void> {
    await this.settings.put({
      id: "folder",
      handle,
      folderName: handle.name,
    });
  }

  async clear(): Promise<void> {
    await this.settings.delete("folder");
  }
}

/** Production singleton used by the app's sync service. */
export const harnessSyncHandleStore = new HarnessSyncHandleStore();

export async function loadStoredHarnessFolder(): Promise<StoredHarnessFolder | null> {
  return harnessSyncHandleStore.load();
}

export async function saveStoredHarnessFolder(
  handle: HarnessSyncFolderHandle,
): Promise<void> {
  await harnessSyncHandleStore.save(handle);
}

export async function clearStoredHarnessFolder(): Promise<void> {
  await harnessSyncHandleStore.clear();
}
