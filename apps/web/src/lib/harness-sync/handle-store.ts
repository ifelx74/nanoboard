import Dexie, { type Table } from "dexie";
import type { HarnessDirectoryHandleLike } from "./writer";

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
 * Separate small IndexedDB (structured-clone storage) for the chosen folder
 * handle — deliberately apart from the app database, which sync never writes.
 */
class HarnessSyncDB extends Dexie {
  settings!: Table<StoredHarnessFolder, string>;

  constructor(name = "nanoboard-harness-sync") {
    super(name);
    this.version(1).stores({ settings: "&id" });
  }
}

const harnessSyncDb = new HarnessSyncDB();

export async function loadStoredHarnessFolder(): Promise<StoredHarnessFolder | null> {
  const stored = await harnessSyncDb.settings.get("folder");
  return stored ?? null;
}

export async function saveStoredHarnessFolder(
  handle: HarnessSyncFolderHandle,
): Promise<void> {
  await harnessSyncDb.settings.put({
    id: "folder",
    handle,
    folderName: handle.name,
  });
}

export async function clearStoredHarnessFolder(): Promise<void> {
  await harnessSyncDb.settings.delete("folder");
}
