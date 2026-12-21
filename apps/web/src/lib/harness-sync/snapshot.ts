import type { NanoboardDB } from "@/lib/db/db";
import { readTableRows } from "@/lib/backup/read-tables";
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_TABLES,
  type BackupDocument,
  type BackupTableName,
} from "@/lib/backup/types";

/** Tables a harness snapshot carries, in schema order. */
export const HARNESS_SNAPSHOT_TABLES = [
  "projects",
  "columns",
  "tasks",
  "labels",
  "taskLabels",
  "taskResources",
  "stickies",
  "pages",
  "pageContents",
] as const;

export type HarnessSnapshotTableName = (typeof HARNESS_SNAPSHOT_TABLES)[number];

/** Heavy tables that are always empty in a harness snapshot. */
const HEAVY_TABLES: readonly BackupTableName[] = [
  "whiteboards",
  "whiteboardPreviews",
  "pageAssets",
];

/**
 * Create a slim harness snapshot: the backup envelope verbatim (format,
 * version, app version, exported-at, tables in schema order) carrying only
 * the tables a coding harness needs. Heavy tables are present but always
 * empty, and the envelope carries the `harnessSnapshot` marker so restore
 * can refuse it. One consistent read, mirroring `createBackupDocument`.
 */
export async function createHarnessSnapshotDocument(
  db: NanoboardDB,
): Promise<BackupDocument> {
  const carried = await readTableRows(db, HARNESS_SNAPSHOT_TABLES);

  const tables = {} as BackupDocument["tables"];
  for (const name of BACKUP_TABLES) {
    if ((HEAVY_TABLES as readonly string[]).includes(name)) {
      (tables as unknown as Record<string, unknown[]>)[name] = [];
    } else {
      (tables as unknown as Record<string, unknown[]>)[name] =
        carried[name as HarnessSnapshotTableName];
    }
  }

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_FORMAT_VERSION,
    appVersion: __APP_VERSION__,
    exportedAt: new Date().toISOString(),
    harnessSnapshot: true,
    tables,
  };
}

/** Small stable string hash (FNV-1a) for timestamp-less content payloads. */
function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Change fingerprint over exactly the carried tables: ids + `updatedAt` for
 * timestamped tables, plus counts/content fingerprints for the
 * timestamp-less `taskLabels` and `pageContents`. Whiteboard/asset-only
 * changes never move it. Suitable as a Dexie `liveQuery` result.
 */
export async function readHarnessSnapshotFingerprint(
  db: NanoboardDB,
): Promise<string> {
  // One exported carried-tables list drives both snapshot production and
  // fingerprinting; the two timestamp-less tables get content-aware parts,
  // every other carried table contributes id + updatedAt.
  const carried = await readTableRows(db, HARNESS_SNAPSHOT_TABLES);
  const lines: string[] = [];

  for (const name of HARNESS_SNAPSHOT_TABLES) {
    if (name === "taskLabels") {
      const rows = carried.taskLabels as { taskId: string; labelId: string }[];
      const parts = rows.map((row) => `${row.taskId}:${row.labelId}`).sort();
      lines.push(`taskLabels#${rows.length}#${parts.join(",")}`);
    } else if (name === "pageContents") {
      const rows = carried.pageContents as {
        pageId: string;
        contentJson: unknown;
        contentText: string;
      }[];
      const parts = rows
        .map((row) => {
          const json = JSON.stringify(row.contentJson);
          return `${row.pageId}:${row.contentText.length}:${json.length}:${hashString(row.contentText)}:${hashString(json)}`;
        })
        .sort();
      lines.push(`pageContents#${rows.length}#${parts.join(",")}`);
    } else {
      const rows = carried[name] as { id: string; updatedAt: number }[];
      const parts = rows.map((row) => `${row.id}:${row.updatedAt}`).sort();
      lines.push(`${name}#${rows.length}#${parts.join(",")}`);
    }
  }

  return lines.join("\n");
}
