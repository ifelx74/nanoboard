import { describe, expect, it } from "vitest";
import { serializeBackupDocument } from "../backup/serialize";
import { buildTestContents, createTestDb, seedTestDb } from "../db/test-db";
import { createHarnessSnapshotDocument } from "./snapshot";
import { FakeFolderHandle } from "./test-handles";
import { writeHarnessSnapshot } from "./writer";

describe("writeHarnessSnapshot", () => {
  it("creates .nano/backup.json with exactly the serialized snapshot, overwriting on a second write", async () => {
    const db = createTestDb();
    await seedTestDb(db, buildTestContents());
    const document = await createHarnessSnapshotDocument(db);
    await db.close();

    const folder = new FakeFolderHandle("my-project");
    await writeHarnessSnapshot(folder, document);
    expect(folder.snapshotText()).toBe(serializeBackupDocument(document));
    expect(folder.snapshotText()).not.toContain("\n");

    const second = { ...document, exportedAt: "2026-01-01T00:00:00.000Z" };
    await writeHarnessSnapshot(folder, second);
    expect(folder.snapshotText()).toBe(serializeBackupDocument(second));
  });

  it("propagates write failures as errors", async () => {
    const db = createTestDb();
    const document = await createHarnessSnapshotDocument(db);
    await db.close();

    const failingFolder = new FakeFolderHandle("my-project");
    failingFolder.failWritesWith(new Error("disk full"));

    await expect(writeHarnessSnapshot(failingFolder, document)).rejects.toThrow(
      "disk full",
    );
  });
});
