#!/usr/bin/env node
// nanoboard MCP reader: a dependency-free, read-only local MCP server over
// stdio (no listening port). Spawned by OpenCode / Claude Code, it answers
// questions about a nanoboard snapshot — a full manual backup export or the
// harness-sync mirror — placed at `.nano/backup.json` relative to the working
// directory (override with NANOBOARD_SNAPSHOT_PATH). The file is re-read on
// every tool call, never cached, and heavy tables (whiteboards, page assets)
// are ignored. Answers resolve storage IDs to domain vocabulary: project
// keys, task keys, column names/slugs, and label names, plus `exportedAt` so
// staleness is visible. A missing/corrupt/non-backup snapshot is a clear tool
// error, never a crash and never an empty board presented as truth.
import { readFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";

const SERVER_INFO = { name: "nanoboard", version: "0.1.0" };
const DEFAULT_PROTOCOL = "2024-11-05";
// Cross-runtime contract: the reader validates the snapshot envelope without
// sharing code with the TS writer (which owns its carried-tables list in
// snapshot.ts). Keep the two in sync by hand when the snapshot shape changes.
const REQUIRED_TABLES = [
  "projects",
  "columns",
  "tasks",
  "labels",
  "taskLabels",
  "pages",
  "pageContents",
];

const TOOLS = [
  {
    name: "nanoboard_list_projects",
    description:
      "List nanoboard projects with their project key, name, and task counts (active, archived, total). Every answer includes the snapshot's exportedAt time — check it for staleness.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "nanoboard_list_tasks",
    description:
      "List tasks by task key (e.g. WR-1) with column name/slug, priority, dates, label names, and parent task key where relevant. Optionally filter by projectKey (e.g. WR) and by column (slug like in-progress or name like 'In Progress'). Archived tasks are excluded unless includeArchived is true. Includes exportedAt for freshness.",
    inputSchema: {
      type: "object",
      properties: {
        projectKey: {
          type: "string",
          description: "Project key filter, e.g. WR (case-insensitive).",
        },
        column: {
          type: "string",
          description:
            "Column filter: slug (in-progress) or display name (In Progress), case-insensitive.",
        },
        includeArchived: {
          type: "boolean",
          description: "Include archived tasks. Defaults to false.",
        },
      },
    },
  },
  {
    name: "nanoboard_get_task",
    description:
      "Get one task's full detail by task key (e.g. WR-1): title, description, column, priority, dates, label names, parent task key, resources, and subtasks by task key. Includes exportedAt for freshness.",
    inputSchema: {
      type: "object",
      required: ["taskKey"],
      properties: {
        taskKey: {
          type: "string",
          description: "Task key, e.g. WR-1 (case-insensitive project key).",
        },
      },
    },
  },
  {
    name: "nanoboard_search_pages",
    description:
      "Search pages by title and Page content text, returning project key/title/snippet per match (archived pages excluded unless includeArchived is true). Includes exportedAt for freshness.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          description:
            "Text to find in page titles and body text (case-insensitive).",
        },
        projectKey: {
          type: "string",
          description: "Optional project key filter, e.g. WR.",
        },
        includeArchived: {
          type: "boolean",
          description: "Include archived pages. Defaults to false.",
        },
      },
    },
  },
];

class ToolError extends Error {}

// ---------- snapshot loading (fresh on every tool call) ----------

function snapshotPath() {
  const override = process.env.NANOBOARD_SNAPSHOT_PATH;
  return override
    ? path.resolve(override)
    : path.join(process.cwd(), ".nano", "backup.json");
}

async function loadSnapshot() {
  const file = snapshotPath();
  let raw;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") {
      throw new ToolError(
        `nanoboard snapshot not found at ${file} (.nano/backup.json relative to the working directory). ` +
          `Export a backup from nanoboard (Settings → Data) and save it there, or connect a folder in the Coding harness sync card.`,
      );
    }
    throw new ToolError(
      `could not read nanoboard snapshot at ${file}: ${err.message}`,
    );
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch (err) {
    throw new ToolError(
      `nanoboard snapshot at ${file} is corrupt: invalid JSON (${err.message}). Re-export the snapshot and try again.`,
    );
  }
  const notBackup = () =>
    new ToolError(
      `file at ${file} is not a nanoboard-backup snapshot (expected format "nanoboard-backup" with exportedAt and tables). ` +
        `Place a nanoboard backup export at .nano/backup.json and try again.`,
    );
  if (
    !doc ||
    typeof doc !== "object" ||
    doc.format !== "nanoboard-backup" ||
    typeof doc.exportedAt !== "string" ||
    !doc.exportedAt ||
    !doc.tables ||
    typeof doc.tables !== "object"
  ) {
    throw notBackup();
  }
  for (const name of REQUIRED_TABLES) {
    if (!Array.isArray(doc.tables[name])) {
      throw new ToolError(
        `nanoboard snapshot at ${file} is corrupt: missing or invalid "${name}" table. Re-export the snapshot and try again.`,
      );
    }
  }
  if (!Array.isArray(doc.tables.taskResources)) doc.tables.taskResources = [];
  return doc;
}

// ---------- domain resolution ----------

function indexBy(rows, key) {
  const map = new Map();
  for (const row of rows) if (row && row[key] != null) map.set(row[key], row);
  return map;
}

function buildContext(doc) {
  const t = doc.tables;
  const labelsByTask = new Map();
  const labelById = indexBy(t.labels, "id");
  for (const link of t.taskLabels) {
    const label = labelById.get(link.labelId);
    if (!label) continue;
    if (!labelsByTask.has(link.taskId)) labelsByTask.set(link.taskId, []);
    labelsByTask.get(link.taskId).push(label.name);
  }
  for (const names of labelsByTask.values())
    names.sort((a, b) => a.localeCompare(b));

  const resourcesByTask = new Map();
  for (const r of t.taskResources) {
    if (!resourcesByTask.has(r.taskId)) resourcesByTask.set(r.taskId, []);
    resourcesByTask.get(r.taskId).push({ title: r.title ?? null, url: r.url });
  }

  return {
    exportedAt: doc.exportedAt,
    projects: t.projects,
    projectById: indexBy(t.projects, "id"),
    columnById: indexBy(t.columns, "id"),
    tasks: t.tasks,
    taskById: indexBy(t.tasks, "id"),
    labelsByTask,
    resourcesByTask,
    pages: t.pages,
    pageContentByPageId: indexBy(t.pageContents, "pageId"),
  };
}

function projectKeyOf(project) {
  return project ? String(project.slug).toUpperCase() : null;
}

function taskKeyOf(project, task) {
  const projectKey = projectKeyOf(project);
  return projectKey && task ? `${projectKey}-${task.number}` : null;
}

function columnOf(ctx, task) {
  const column = ctx.columnById.get(task.columnId);
  if (column)
    return { name: column.name, slug: column.slug, position: column.position };
  const slug = task.status ?? "";
  return { name: slug, slug, position: 0 };
}

function summarizeTask(ctx, task, { detail = false } = {}) {
  const project = ctx.projectById.get(task.projectId);
  const column = columnOf(ctx, task);
  const summary = {
    taskKey: taskKeyOf(project, task),
    title: task.title,
    projectKey: projectKeyOf(project),
    columnName: column.name,
    columnSlug: column.slug,
    priority: task.priority,
    labels: ctx.labelsByTask.get(task.id) ?? [],
  };
  if (task.startDate) summary.startDate = task.startDate;
  if (task.dueDate) summary.dueDate = task.dueDate;
  if (task.parentId) {
    const parent = ctx.taskById.get(task.parentId);
    summary.parentTaskKey = parent
      ? taskKeyOf(ctx.projectById.get(parent.projectId), parent)
      : null;
  }
  if (task.archivedAt) summary.archivedAt = task.archivedAt;
  if (detail) {
    summary.description = task.description ?? "";
    summary.resources = ctx.resourcesByTask.get(task.id) ?? [];
    // Archived subtasks follow the same handling as list_tasks: excluded
    // from the work surfaces by default, so they never leak here either.
    const subtasks = ctx.tasks
      .filter((t) => t.parentId === task.id && !t.archivedAt)
      .sort(byTaskDisplay(ctx))
      .map((t) => summarizeTask(ctx, t));
    summary.subtasks = subtasks;
  }
  return summary;
}

function byProjectPosition(ctx) {
  return (a, b) => {
    const pa = ctx.projectById.get(a.projectId);
    const pb = ctx.projectById.get(b.projectId);
    return (
      (pa?.position ?? 0) - (pb?.position ?? 0) ||
      String(pa?.slug ?? "").localeCompare(String(pb?.slug ?? ""))
    );
  };
}

function byTaskDisplay(ctx) {
  const byProject = byProjectPosition(ctx);
  return (a, b) =>
    byProject(a, b) ||
    columnOf(ctx, a).position - columnOf(ctx, b).position ||
    (a.position ?? 0) - (b.position ?? 0) ||
    (a.number ?? 0) - (b.number ?? 0);
}

function normalizeColumnFilter(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

function matchesColumn(ctx, task, filter) {
  const column = columnOf(ctx, task);
  const wanted = String(filter).trim().toLowerCase();
  return (
    String(column.slug).toLowerCase() === wanted ||
    String(column.name).toLowerCase() === wanted ||
    normalizeColumnFilter(column.slug) === normalizeColumnFilter(filter) ||
    normalizeColumnFilter(column.name) === wanted.replace(/[\s_]+/g, "-")
  );
}

// ---------- tools ----------

// Only the argument names advertised in the tool schemas above are read;
// undocumented aliases are not accepted.
function argString(args, name) {
  return typeof args?.[name] === "string" && args[name].trim()
    ? args[name]
    : undefined;
}

function toolListProjects(ctx) {
  const projects = [...ctx.projects].sort(
    (a, b) =>
      (a.position ?? 0) - (b.position ?? 0) ||
      String(a.slug).localeCompare(String(b.slug)),
  );
  return {
    exportedAt: ctx.exportedAt,
    projects: projects.map((project) => {
      const tasks = ctx.tasks.filter((t) => t.projectId === project.id);
      const archived = tasks.filter((t) => t.archivedAt).length;
      return {
        projectKey: projectKeyOf(project),
        name: project.name,
        ...(project.description ? { description: project.description } : {}),
        taskCount: tasks.length - archived,
        archivedTaskCount: archived,
        totalTaskCount: tasks.length,
      };
    }),
  };
}

function toolListTasks(ctx, args) {
  const projectKey = argString(args, "projectKey");
  const column = argString(args, "column");
  const includeArchived = args?.includeArchived === true;
  const wantedProject = projectKey?.trim().toUpperCase();

  const tasks = ctx.tasks
    .filter((t) => includeArchived || !t.archivedAt)
    .filter((t) => {
      if (!wantedProject) return true;
      const project = ctx.projectById.get(t.projectId);
      return projectKeyOf(project) === wantedProject;
    })
    .filter((t) => !column || matchesColumn(ctx, t, column))
    .filter((t) => taskKeyOf(ctx.projectById.get(t.projectId), t) !== null)
    .sort(byTaskDisplay(ctx))
    .map((t) => summarizeTask(ctx, t));

  return {
    exportedAt: ctx.exportedAt,
    ...(wantedProject ? { projectKey: wantedProject } : {}),
    ...(column ? { column } : {}),
    includeArchived,
    tasks,
  };
}

function parseTaskKey(raw) {
  const match = /^([A-Za-z0-9]{1,5})-(\d+)$/.exec(raw.trim());
  if (!match)
    throw new ToolError(`invalid task key "${raw}" (expected e.g. WR-1).`);
  return { projectKey: match[1].toUpperCase(), number: Number(match[2]) };
}

function toolGetTask(ctx, args) {
  const raw = argString(args, "taskKey");
  if (!raw)
    throw new ToolError(
      `nanoboard_get_task requires a taskKey argument (e.g. "WR-1").`,
    );
  const { projectKey, number } = parseTaskKey(raw);
  const task = ctx.tasks.find((t) => {
    const project = ctx.projectById.get(t.projectId);
    return projectKeyOf(project) === projectKey && t.number === number;
  });
  if (!task)
    throw new ToolError(
      `no task found for task key ${projectKey}-${number} in this snapshot.`,
    );
  return {
    exportedAt: ctx.exportedAt,
    task: summarizeTask(ctx, task, { detail: true }),
  };
}

function extractJsonText(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (typeof node.text === "string") out.push(node.text);
  if (Array.isArray(node.content))
    for (const child of node.content) extractJsonText(child, out);
  return out;
}

function pageBodyText(ctx, page) {
  const content = ctx.pageContentByPageId.get(page.id);
  if (!content) return "";
  if (typeof content.contentText === "string" && content.contentText.trim())
    return content.contentText;
  return extractJsonText(content.contentJson).join("\n");
}

function makeSnippet(body, title, query) {
  const collapsed = body.replace(/\s+/g, " ").trim();
  const idx = collapsed.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0) return collapsed.slice(0, 160);
  const start = Math.max(0, idx - 60);
  const end = Math.min(collapsed.length, idx + query.length + 100);
  return `${start > 0 ? "…" : ""}${collapsed.slice(start, end)}${end < collapsed.length ? "…" : ""}`;
}

function toolSearchPages(ctx, args) {
  const query = argString(args, "query");
  if (!query)
    throw new ToolError(
      `nanoboard_search_pages requires a non-empty query argument.`,
    );
  const needle = query.trim().toLowerCase();
  const projectKey = argString(args, "projectKey")?.trim().toUpperCase();
  const includeArchived = args?.includeArchived === true;

  const pages = ctx.pages
    .filter((p) => includeArchived || !p.archivedAt)
    .filter((p) => {
      if (!projectKey) return true;
      const project = ctx.projectById.get(p.projectId);
      return projectKeyOf(project) === projectKey;
    })
    .map((page) => {
      const project = ctx.projectById.get(page.projectId);
      const body = pageBodyText(ctx, page);
      const inTitle = String(page.title ?? "")
        .toLowerCase()
        .includes(needle);
      const inBody = body.toLowerCase().includes(needle);
      if (!inTitle && !inBody) return null;
      return {
        title: page.title || "",
        projectKey: projectKeyOf(project),
        projectName: project?.name ?? null,
        snippet: makeSnippet(body, page.title, query.trim()),
        matchedIn: [
          ...(inTitle ? ["title"] : []),
          ...(inBody ? ["content"] : []),
        ],
        _projectPosition: project?.position ?? 0,
      };
    })
    .filter(Boolean)
    .sort(
      (a, b) =>
        a._projectPosition - b._projectPosition ||
        a.title.localeCompare(b.title),
    )
    .map(({ _projectPosition, ...page }) => page);

  return { exportedAt: ctx.exportedAt, query: query.trim(), pages };
}

async function callTool(name, args = {}) {
  const doc = await loadSnapshot(); // fresh read on every call — never cached
  const ctx = buildContext(doc);
  switch (name) {
    case "nanoboard_list_projects":
      return toolListProjects(ctx);
    case "nanoboard_list_tasks":
      return toolListTasks(ctx, args);
    case "nanoboard_get_task":
      return toolGetTask(ctx, args);
    case "nanoboard_search_pages":
      return toolSearchPages(ctx, args);
    default:
      throw new ToolError(
        `unknown tool "${name}". Available: ${TOOLS.map((t) => t.name).join(", ")}.`,
      );
  }
}

function toolResult(payload) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function toolErrorResult(err) {
  return {
    content: [{ type: "text", text: `Error: ${err.message}` }],
    isError: true,
  };
}

// ---------- MCP stdio transport (newline-delimited JSON-RPC 2.0) ----------

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function handleMessage(msg) {
  const isNotification = msg.id === undefined || msg.id === null;
  try {
    switch (msg.method) {
      case "initialize": {
        const requested = msg.params?.protocolVersion;
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion:
              typeof requested === "string" && requested
                ? requested
                : DEFAULT_PROTOCOL,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
            instructions:
              "Read-only nanoboard reader over the snapshot at .nano/backup.json. Answers use project keys, task keys, column names, and label names, and include exportedAt — check it, the snapshot may be stale.",
          },
        });
        return;
      }
      case "ping":
        if (!isNotification) send({ jsonrpc: "2.0", id: msg.id, result: {} });
        return;
      case "tools/list":
        if (!isNotification)
          send({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } });
        return;
      case "tools/call": {
        if (isNotification) return;
        const name = msg.params?.name;
        const args = msg.params?.arguments ?? {};
        let result;
        try {
          if (typeof name !== "string" || !name)
            throw new ToolError("tools/call requires a tool name.");
          result = toolResult(await callTool(name, args));
        } catch (err) {
          result = toolErrorResult(
            err instanceof ToolError ? err : new ToolError(err.message),
          );
        }
        send({ jsonrpc: "2.0", id: msg.id, result });
        return;
      }
      default:
        if (!isNotification) {
          send({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32601, message: `method not found: ${msg.method}` },
          });
        }
    }
  } catch (err) {
    if (!isNotification) {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32603, message: String(err?.message ?? err) },
      });
    }
  }
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    send({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "parse error: invalid JSON" },
    });
    return;
  }
  if (Array.isArray(msg)) {
    for (const entry of msg) void handleMessage(entry);
  } else {
    void handleMessage(msg);
  }
});
