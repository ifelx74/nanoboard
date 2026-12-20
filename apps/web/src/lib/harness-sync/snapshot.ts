import type { NanoboardDB } from "@/lib/db/db";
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
  const carried = {} as Record<HarnessSnapshotTableName, unknown[]>;

  await db.transaction(
    "r",
    HARNESS_SNAPSHOT_TABLES.map((name) => db.table(name)),
    async () => {
      for (const name of HARNESS_SNAPSHOT_TABLES) {
        carried[name] = await db.table(name).toArray();
      }
    },
  );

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
  const lines: string[] = [];

  const timestamped = [
    "projects",
    "columns",
    "tasks",
    "labels",
    "taskResources",
    "stickies",
    "pages",
  ] as const;
  for (const name of timestamped) {
    const rows = (await db.table(name).toArray()) as {
      id: string;
      updatedAt: number;
    }[];
    const parts = rows.map((row) => `${row.id}:${row.updatedAt}`).sort();
    lines.push(`${name}#${rows.length}#${parts.join(",")}`);
  }

  const taskLabels = (await db.taskLabels.toArray()) as {
    taskId: string;
    labelId: string;
  }[];
  const labelParts = taskLabels
    .map((row) => `${row.taskId}:${row.labelId}`)
    .sort();
  lines.push(`taskLabels#${taskLabels.length}#${labelParts.join(",")}`);

  const pageContents = await db.pageContents.toArray();
  const contentParts = pageContents
    .map((row) => {
      const json = JSON.stringify(row.contentJson);
      return `${row.pageId}:${row.contentText.length}:${json.length}:${hashString(row.contentText)}:${hashString(json)}`;
    })
    .sort();
  lines.push(`pageContents#${pageContents.length}#${contentParts.join(",")}`);

  return lines.join("\n");
}
