import { serializeBackupDocument } from "@/lib/backup/serialize";
import type { BackupDocument } from "@/lib/backup/types";

/** Minimal writable surface the snapshot writer needs (tests fake it). */
export interface HarnessWritableLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void> | void;
}

/** Minimal file-handle surface the snapshot writer needs. */
export interface HarnessFileHandleLike {
  createWritable(): Promise<HarnessWritableLike>;
}

/** Minimal directory-handle surface the snapshot writer needs. */
export interface HarnessDirectoryHandleLike {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<HarnessDirectoryHandleLike>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<HarnessFileHandleLike>;
}

/** Snapshot directory/file names inside the chosen folder. */
export const HARNESS_SNAPSHOT_DIRECTORY = ".nano";
export const HARNESS_SNAPSHOT_FILENAME = "backup.json";

/**
 * Write the serialized (minified) snapshot to `.nano/backup.json` inside the
 * chosen folder, overwriting any existing file. Write failures propagate.
 */
export async function writeHarnessSnapshot(
  directory: HarnessDirectoryHandleLike,
  document: BackupDocument,
): Promise<void> {
  const nanoDirectory = await directory.getDirectoryHandle(
    HARNESS_SNAPSHOT_DIRECTORY,
    { create: true },
  );
  const file = await nanoDirectory.getFileHandle(HARNESS_SNAPSHOT_FILENAME, {
    create: true,
  });
  const writable = await file.createWritable();
  try {
    await writable.write(serializeBackupDocument(document));
    await writable.close();
  } catch (cause) {
    try {
      await writable.abort?.();
    } catch {
      // Best-effort abort; the original failure is the one to surface.
    }
    throw cause;
  }
}
