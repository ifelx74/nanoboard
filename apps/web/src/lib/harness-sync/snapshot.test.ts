import { describe, expect, it } from "vitest";
import { parseBackupDocument, applyBackupDocument } from "../backup/apply";
import { serializeBackupDocument } from "../backup/serialize";
import { BACKUP_TABLES } from "../backup/types";
import { columnSlug } from "../db/schema";
import {
  buildTestContents,
  createTestDb,
  makePageAsset,
  seedTestDb,
  TEST_NOW,
} from "../db/test-db";
import {
  createHarnessSnapshotDocument,
  readHarnessSnapshotFingerprint,
} from "./snapshot";

describe("createHarnessSnapshotDocument", () => {
  it("carries carried tables verbatim, heavy tables empty, marker present, parses as backup", async () => {
    const db = createTestDb();
    const contents = buildTestContents();
    await seedTestDb(db, contents);

    const document = await createHarnessSnapshotDocument(db);

    expect(document.format).toBe("nanoboard-backup");
    expect(document.version).toBe(1);
    expect(document.appVersion).toBe(__APP_VERSION__);
    expect(new Date(document.exportedAt).toISOString()).toBe(
      document.exportedAt,
    );
    expect(document.harnessSnapshot).toBe(true);
    expect(Object.keys(document.tables)).toEqual([...BACKUP_TABLES]);

    expect(document.tables.projects).toEqual(contents.projects);
    expect(document.tables.columns).toEqual(contents.columns);
    expect(document.tables.tasks).toEqual(contents.tasks);
    expect(document.tables.labels).toEqual(contents.labels);
    expect(document.tables.taskLabels).toEqual(contents.taskLabels);
    expect(document.tables.taskResources).toEqual(contents.taskResources);
    expect(document.tables.stickies).toEqual(contents.stickies);
    expect(document.tables.pages).toEqual(contents.pages);
    expect(document.tables.pageContents).toEqual(contents.pageContents);

    expect(document.tables.whiteboards).toEqual([]);
    expect(document.tables.whiteboardPreviews).toEqual([]);
    expect(document.tables.pageAssets).toEqual([]);

    const parsed = parseBackupDocument(serializeBackupDocument(document));
    expect(parsed).toEqual(document);
    expect(parsed.harnessSnapshot).toBe(true);

    await db.close();
  });
});

describe("readHarnessSnapshotFingerprint", () => {
  it("changes on task, label-assignment, and page-content edits", async () => {
    const db = createTestDb();
    await seedTestDb(db);
    const before = await readHarnessSnapshotFingerprint(db);

    await db.tasks.update("task-1", {
      title: "Renamed task",
      updatedAt: TEST_NOW + 1000,
    });
    const afterTaskEdit = await readHarnessSnapshotFingerprint(db);
    expect(afterTaskEdit).not.toBe(before);

    await db.taskLabels.put({ taskId: "task-2", labelId: "label-bug" });
    const afterLabelAttach = await readHarnessSnapshotFingerprint(db);
    expect(afterLabelAttach).not.toBe(afterTaskEdit);

    await db.pageContents.update("page-1", {
      contentText: "Overview\nRevised local-first architecture.",
    });
    const afterPageSave = await readHarnessSnapshotFingerprint(db);
    expect(afterPageSave).not.toBe(afterLabelAttach);

    await db.close();
  });

  it("changes on column move, task archive, label detach, and page-content save", async () => {
    const db = createTestDb();
    await seedTestDb(db);
    let previous = await readHarnessSnapshotFingerprint(db);

    // Column move: task leaves column-1 (backlog) for column-2.
    await db.tasks.update("task-1", {
      columnId: "column-2",
      status: columnSlug("in-progress"),
      updatedAt: TEST_NOW + 1000,
    });
    const afterMove = await readHarnessSnapshotFingerprint(db);
    expect(afterMove).not.toBe(previous);
    previous = afterMove;

    // Archive: task-2 gains the archivedAt stamp.
    await db.tasks.update("task-2", {
      archivedAt: TEST_NOW + 2000,
      updatedAt: TEST_NOW + 2000,
    });
    const afterArchive = await readHarnessSnapshotFingerprint(db);
    expect(afterArchive).not.toBe(previous);
    previous = afterArchive;

    // Label detach: the seeded task-1/label-bug assignment is removed.
    await db.taskLabels.delete(["task-1", "label-bug"]);
    const afterDetach = await readHarnessSnapshotFingerprint(db);
    expect(afterDetach).not.toBe(previous);
    previous = afterDetach;

    // Page-content save: a new contentJson body (same text length class).
    await db.pageContents.update("page-1", {
      contentJson: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Rewritten body." }],
          },
        ],
      },
      contentText: "Rewritten body.",
    });
    expect(await readHarnessSnapshotFingerprint(db)).not.toBe(previous);

    await db.close();
  });

  it("does not change on whiteboard-only or page-asset-only edits", async () => {
    const db = createTestDb();
    await seedTestDb(db);
    const before = await readHarnessSnapshotFingerprint(db);

    await db.whiteboards.update("whiteboard-1", {
      updatedAt: TEST_NOW + 5000,
    });
    await db.whiteboardPreviews.update("project-1", {
      updatedAt: TEST_NOW + 5000,
    });
    await db.pageAssets.put(
      makePageAsset({ id: "page-asset-2", createdAt: TEST_NOW + 5000 }),
    );

    expect(await readHarnessSnapshotFingerprint(db)).toBe(before);
    await db.close();
  });
});

describe("restore refusal", () => {
  it("applyBackupDocument refuses a marked harness snapshot with zero writes", async () => {
    const source = createTestDb();
    await seedTestDb(source, buildTestContents());
    const snapshot = await createHarnessSnapshotDocument(source);
    const parsed = parseBackupDocument(serializeBackupDocument(snapshot));
    await source.close();

    const target = createTestDb();
    const targetContents = buildTestContents(TEST_NOW + 60_000);
    await seedTestDb(target, targetContents);

    await expect(applyBackupDocument(target, parsed)).rejects.toThrow(
      /harness snapshot/i,
    );

    expect(await target.projects.toArray()).toEqual(targetContents.projects);
    expect(await target.tasks.toArray()).toEqual(targetContents.tasks);
    expect(await target.whiteboards.toArray()).toEqual(
      targetContents.whiteboards,
    );
    expect(await target.pageAssets.count()).toBe(
      targetContents.pageAssets.length,
    );

    await target.close();
  });
});
