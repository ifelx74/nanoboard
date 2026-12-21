// Protocol-level test for the nanoboard MCP reader (ticket 01).
// Spawns the real server process and drives it with initialize / tools-list /
// tools-call NDJSON messages against a fixture snapshot, asserting only the
// answers an agent would see. Runnable with plain Node: `node --test server.test.mjs`
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "server.mjs",
);
const EXPORTED_AT = "2026-12-20T10:00:00.000Z";
const NOW = 1_700_000_000_000;

function fixture() {
  return {
    format: "nanoboard-backup",
    version: 1,
    appVersion: "0.0.0-test",
    exportedAt: EXPORTED_AT,
    tables: {
      // ZZ listed first on purpose: display order is `position`, not array order.
      projects: [
        {
          id: "p-zz",
          name: "Zeta",
          slug: "ZZ",
          icon: "Layout",
          position: 1,
          lastTaskNumber: 1,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "p-wr",
          name: "Write",
          slug: "WR",
          icon: "Layout",
          position: 0,
          lastTaskNumber: 3,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      columns: [
        {
          id: "c-wr-backlog",
          projectId: "p-wr",
          name: "Backlog",
          slug: "backlog",
          position: 0,
          isFinal: false,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "c-wr-progress",
          projectId: "p-wr",
          name: "In Progress",
          slug: "in-progress",
          position: 1,
          isFinal: false,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "c-wr-done",
          projectId: "p-wr",
          name: "Completed",
          slug: "done",
          position: 2,
          isFinal: true,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "c-zz-backlog",
          projectId: "p-zz",
          name: "Backlog",
          slug: "backlog",
          position: 0,
          isFinal: false,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      tasks: [
        {
          id: "t-wr-1",
          projectId: "p-wr",
          columnId: "c-wr-backlog",
          status: "backlog",
          title: "Draft launch post",
          description: "Parent task description about the API launch.",
          position: 0,
          number: 1,
          priority: "high",
          dueDate: "2026-01-31",
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "t-wr-2",
          projectId: "p-wr",
          columnId: "c-wr-progress",
          status: "in-progress",
          parentId: "t-wr-1",
          title: "Write the subtask part",
          description: "Subtask body.",
          position: 0,
          number: 2,
          priority: "medium",
          startDate: "2026-01-02",
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "t-wr-3",
          projectId: "p-wr",
          columnId: "c-wr-done",
          status: "done",
          title: "Archive me",
          description: "Done and archived.",
          position: 0,
          number: 3,
          priority: "low",
          archivedAt: NOW + 5,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "t-wr-4",
          projectId: "p-wr",
          columnId: "c-wr-done",
          status: "done",
          parentId: "t-wr-1",
          title: "Archived subtask",
          description: "Done, archived subtask.",
          position: 1,
          number: 4,
          priority: "low",
          archivedAt: NOW + 6,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "t-zz-1",
          projectId: "p-zz",
          columnId: "c-zz-backlog",
          status: "backlog",
          title: "Zeta chore",
          description: "",
          position: 0,
          number: 1,
          priority: "no-priority",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      labels: [
        {
          id: "l-bug",
          projectId: "p-wr",
          name: "bug",
          color: "red",
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "l-docs",
          projectId: "p-wr",
          name: "docs",
          color: "gray",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      taskLabels: [
        { taskId: "t-wr-1", labelId: "l-docs" },
        { taskId: "t-wr-1", labelId: "l-bug" },
      ],
      taskResources: [],
      stickies: [],
      // Heavy tables: present in a full manual backup, ignored by the reader.
      whiteboards: [
        {
          id: "wb-1",
          projectId: "p-wr",
          elements: [{ type: "rectangle" }],
          appState: {},
          files: {},
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      whiteboardPreviews: [],
      pages: [
        {
          id: "pg-decisions",
          projectId: "p-wr",
          title: "Architecture decisions",
          logo: null,
          isFavorite: false,
          isLocked: false,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "pg-roadmap",
          projectId: "p-zz",
          title: "API roadmap",
          logo: null,
          isFavorite: false,
          isLocked: false,
          createdAt: NOW,
          updatedAt: NOW,
        },
        {
          id: "pg-old",
          projectId: "p-wr",
          title: "Old API notes",
          logo: null,
          isFavorite: false,
          isLocked: false,
          archivedAt: NOW,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      pageContents: [
        {
          pageId: "pg-decisions",
          projectId: "p-wr",
          contentJson: { type: "doc", content: [] },
          contentText: "We chose the API gateway after reviewing options.",
        },
        {
          pageId: "pg-roadmap",
          projectId: "p-zz",
          contentJson: { type: "doc", content: [] },
          contentText: "Quarterly planning.",
        },
        {
          pageId: "pg-old",
          projectId: "p-wr",
          contentJson: { type: "doc", content: [] },
          contentText: "API mentions in an archived page.",
        },
      ],
      pageAssets: [],
    },
  };
}

class Client {
  constructor(cwd, env = {}) {
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = "";
    this.stderr = "";
    this.child = spawn(process.execPath, [SERVER], {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...env },
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (d) => {
      this.stderr += d;
    });
    this.child.stdout.on("data", (d) => {
      this.buffer += d;
      let nl;
      while ((nl = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        const waiter = this.pending.get(msg.id);
        if (waiter) {
          this.pending.delete(msg.id);
          waiter(msg);
        }
      }
    });
  }
  send(obj) {
    this.child.stdin.write(JSON.stringify(obj) + "\n");
  }
  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(`timeout waiting for ${method}; stderr=${this.stderr}`),
          ),
        5000,
      );
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }
  notify(method, params) {
    this.send({ jsonrpc: "2.0", method, params });
  }
  async callTool(name, args = {}) {
    const res = await this.request("tools/call", { name, arguments: args });
    assert.equal(
      res.error,
      undefined,
      `tools/call ${name} returned JSON-RPC error: ${JSON.stringify(res.error)}`,
    );
    return res.result;
  }
  close() {
    this.child.kill();
  }
}

function toolJson(result) {
  assert.equal(
    result.isError,
    undefined,
    `expected success, got: ${result.content?.[0]?.text}`,
  );
  const text = result.content.map((c) => c.text ?? "").join("\n");
  return JSON.parse(text);
}

async function withServer(snapshot, fn) {
  const cwd = await mkdtemp(path.join(tmpdir(), "nanoboard-mcp-"));
  const file = path.join(cwd, ".nano", "backup.json");
  if (snapshot !== null) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      typeof snapshot === "string" ? snapshot : JSON.stringify(snapshot),
    );
  }
  const client = new Client(cwd);
  try {
    await fn(client, { cwd, file });
  } finally {
    client.close();
  }
}

async function handshake(client) {
  const init = await client.request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  assert.equal(init.result.serverInfo.name, "nanoboard");
  client.notify("notifications/initialized");
  return init;
}

test("protocol: initialize + tools/list expose the four read-only tools", async () => {
  await withServer(fixture(), async (client) => {
    const init = await handshake(client);
    assert.equal(init.result.protocolVersion, "2024-11-05");
    const listed = await client.request("tools/list", {});
    const names = listed.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "nanoboard_get_task",
      "nanoboard_list_projects",
      "nanoboard_list_tasks",
      "nanoboard_search_pages",
    ]);
    for (const tool of listed.result.tools)
      assert.equal(tool.inputSchema.type, "object");
  });
});

test("list_projects: project keys in display order with task counts and exportedAt", async () => {
  await withServer(fixture(), async (client) => {
    await handshake(client);
    const out = toolJson(await client.callTool("nanoboard_list_projects"));
    assert.equal(out.exportedAt, EXPORTED_AT);
    assert.deepEqual(
      out.projects.map((p) => p.projectKey),
      ["WR", "ZZ"],
    );
    const wr = out.projects[0];
    assert.equal(wr.name, "Write");
    assert.equal(wr.taskCount, 2); // WR-3 and WR-4 are archived: not active tasks
    assert.equal(wr.archivedTaskCount, 2);
    assert.equal(wr.totalTaskCount, 4);
    // No raw storage IDs leak into answers.
    assert.equal(JSON.stringify(out).includes("p-wr"), false);
  });
});

test("list_tasks: task keys, resolved vocabulary, filters, archived handling", async () => {
  await withServer(fixture(), async (client) => {
    await handshake(client);

    const all = toolJson(await client.callTool("nanoboard_list_tasks"));
    assert.equal(all.exportedAt, EXPORTED_AT);
    assert.deepEqual(
      all.tasks.map((t) => t.taskKey),
      ["WR-1", "WR-2", "ZZ-1"],
    );
    const wr1 = all.tasks[0];
    assert.equal(wr1.projectKey, "WR");
    assert.equal(wr1.columnName, "Backlog");
    assert.equal(wr1.columnSlug, "backlog");
    assert.equal(wr1.priority, "high");
    assert.equal(wr1.dueDate, "2026-01-31");
    assert.deepEqual([...wr1.labels].sort(), ["bug", "docs"]);
    const wr2 = all.tasks[1];
    assert.equal(wr2.parentTaskKey, "WR-1");
    assert.equal(wr2.columnName, "In Progress");

    const byProject = toolJson(
      await client.callTool("nanoboard_list_tasks", { projectKey: "wr" }),
    );
    assert.deepEqual(
      byProject.tasks.map((t) => t.taskKey),
      ["WR-1", "WR-2"],
    );

    const byColumnSlug = toolJson(
      await client.callTool("nanoboard_list_tasks", { column: "in-progress" }),
    );
    assert.deepEqual(
      byColumnSlug.tasks.map((t) => t.taskKey),
      ["WR-2"],
    );
    const byColumnName = toolJson(
      await client.callTool("nanoboard_list_tasks", { column: "In Progress" }),
    );
    assert.deepEqual(
      byColumnName.tasks.map((t) => t.taskKey),
      ["WR-2"],
    );

    const withArchived = toolJson(
      await client.callTool("nanoboard_list_tasks", { includeArchived: true }),
    );
    assert.deepEqual(
      withArchived.tasks.map((t) => t.taskKey),
      ["WR-1", "WR-2", "WR-3", "WR-4", "ZZ-1"],
    );
  });
});

test("get_task: full detail by task key, including subtasks and parent", async () => {
  await withServer(fixture(), async (client) => {
    await handshake(client);
    const parent = toolJson(
      await client.callTool("nanoboard_get_task", { taskKey: "WR-1" }),
    );
    assert.equal(parent.exportedAt, EXPORTED_AT);
    assert.equal(parent.task.taskKey, "WR-1");
    assert.match(parent.task.description, /API launch/);
    // WR-4 is an archived subtask: excluded like archived tasks elsewhere.
    assert.deepEqual(
      parent.task.subtasks.map((s) => s.taskKey),
      ["WR-2"],
    );
    assert.deepEqual([...parent.task.labels].sort(), ["bug", "docs"]);

    const child = toolJson(
      await client.callTool("nanoboard_get_task", { taskKey: "wr-2" }),
    );
    assert.equal(child.task.parentTaskKey, "WR-1");
    assert.equal(child.task.columnSlug, "in-progress");

    const missing = await client.callTool("nanoboard_get_task", {
      taskKey: "WR-99",
    });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /WR-99/);
  });
});

test("search_pages: matches title and body text, excludes archived pages", async () => {
  await withServer(fixture(), async (client) => {
    await handshake(client);
    const out = toolJson(
      await client.callTool("nanoboard_search_pages", { query: "api" }),
    );
    assert.equal(out.exportedAt, EXPORTED_AT);
    const titles = out.pages.map((p) => p.title).sort();
    assert.deepEqual(titles, ["API roadmap", "Architecture decisions"]);
    const decisions = out.pages.find(
      (p) => p.title === "Architecture decisions",
    );
    assert.equal(decisions.projectKey, "WR");
    assert.match(decisions.snippet, /API gateway/);
    assert.equal(
      out.pages.find((p) => p.title === "API roadmap").projectKey,
      "ZZ",
    );
  });
});

test("re-reads the snapshot on every call (fresher export is visible immediately)", async () => {
  await withServer(fixture(), async (client, { file }) => {
    await handshake(client);
    const before = toolJson(await client.callTool("nanoboard_list_projects"));
    assert.equal(before.exportedAt, EXPORTED_AT);

    const updated = fixture();
    updated.exportedAt = "2026-12-20T11:00:00.000Z";
    updated.tables.tasks[0].title = "Renamed in the browser";
    await writeFile(file, JSON.stringify(updated));

    const after = toolJson(
      await client.callTool("nanoboard_list_tasks", { projectKey: "WR" }),
    );
    assert.equal(after.exportedAt, "2026-12-20T11:00:00.000Z");
    assert.match(after.tasks[0].title, /Renamed in the browser/);
  });
});

test("missing snapshot: clear tool error, server stays alive", async () => {
  await withServer(null, async (client) => {
    await handshake(client);
    const res = await client.callTool("nanoboard_list_projects");
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /\.nano[/\\]backup\.json/);
    // Never a crash: the protocol still answers after the error.
    const listed = await client.request("tools/list", {});
    assert.ok(listed.result.tools.length >= 4);
  });
});

test("corrupt / non-backup snapshot: clear tool error, never an empty board", async () => {
  await withServer("{not json", async (client, { file }) => {
    await handshake(client);
    const corrupt = await client.callTool("nanoboard_list_tasks");
    assert.equal(corrupt.isError, true);
    assert.match(corrupt.content[0].text, /invalid|corrupt|parse/i);

    await writeFile(file, JSON.stringify({ hello: "world" }));
    const notBackup = await client.callTool("nanoboard_list_projects");
    assert.equal(notBackup.isError, true);
    assert.match(notBackup.content[0].text, /nanoboard-backup|backup/i);
  });
});

test("env override NANOBOARD_SNAPSHOT_PATH points at an explicit file", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "nanoboard-mcp-env-"));
  const file = path.join(cwd, "elsewhere.json");
  await writeFile(file, JSON.stringify(fixture()));
  const client = new Client(cwd, { NANOBOARD_SNAPSHOT_PATH: file });
  try {
    await handshake(client);
    const out = toolJson(await client.callTool("nanoboard_list_projects"));
    assert.deepEqual(
      out.projects.map((p) => p.projectKey),
      ["WR", "ZZ"],
    );
  } finally {
    client.close();
  }
});
