import fs from "node:fs";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const execFileAsync = promisify(execFile);
const scrcpyProcs = new Map(); // serial -> ChildProcess

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_URI = "ui://image-annotator/app.html";
const ANNOTATED_IMAGE_URI = "annotator://latest/image.png";

function getDataDir() {
  const arg = process.argv.find((a) => a.startsWith("--data-dir="));
  const dir = arg ? arg.slice("--data-dir=".length) : path.join(__dirname, "data");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const dataDir = getDataDir();
const imagesDir = path.join(dataDir, "images");
fs.mkdirSync(imagesDir, { recursive: true });
const sessionFile = path.join(dataDir, "latest-session.json");
const settingsFile = path.join(dataDir, "settings.json");
const pendingFile = path.join(dataDir, "pending-source.json");
const annotatedPngFile = path.join(dataDir, "latest-annotated.png");

function guessMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/png";
}

function readJsonSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    }
  } catch {
    // Ignore corrupt state files
  }
  return null;
}

const server = new McpServer({
  name: "image-annotator",
  version: "1.0.0",
});

// 1. UI Resource
server.registerResource(
  "Image Annotator UI",
  APP_URI,
  {
    description: "Interactive canvas editor and positional comment annotator",
    mimeType: "text/html;profile=mcp-app",
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = process.env.IMAGE_ANNOTATOR_APP_HTML || path.join(__dirname, "dist", "app.html");
    const html = fs.readFileSync(htmlPath, "utf8");
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: "text/html;profile=mcp-app",
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  }
);

// 2. Annotated Image Resource (readable by the model via resource_link)
server.registerResource(
  "Latest Annotated Image",
  ANNOTATED_IMAGE_URI,
  {
    description: "The most recently annotated PNG image from the Image Annotator",
    mimeType: "image/png",
  },
  async () => {
    if (!fs.existsSync(annotatedPngFile)) {
      throw new Error("No annotated image has been saved yet.");
    }
    const base64 = fs.readFileSync(annotatedPngFile).toString("base64");
    return {
      contents: [
        {
          uri: ANNOTATED_IMAGE_URI,
          mimeType: "image/png",
          blob: base64,
        },
      ],
    };
  }
);

// 2b. Per-tab Annotated Image Resource Template (supports attaching multiple images)
server.registerResource(
  "Annotated Image Tab",
  new ResourceTemplate("annotator://images/{id}.png", { list: undefined }),
  {
    description: "An annotated PNG image for a specific tab in the Image Annotator",
    mimeType: "image/png",
  },
  async (uri, { id }) => {
    const safeId = String(id).replace(/[^a-zA-Z0-9_-]/g, "");
    const targetFile = path.join(imagesDir, `${safeId}.png`);
    if (!fs.existsSync(targetFile)) {
      throw new Error(`Annotated image '${safeId}' not found.`);
    }
    const base64 = fs.readFileSync(targetFile).toString("base64");
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: "image/png",
          blob: base64,
        },
      ],
    };
  }
);

// 3. Entrypoint Tool (Aux Pane)
server.registerTool(
  "open_annotator",
  {
    title: "Image Annotator",
    description:
      "Open the interactive image editor and positional comment annotator in the side pane. Optionally pass imagePath to load an image from disk.",
    inputSchema: {
      imagePath: z
        .string()
        .optional()
        .describe("Optional path to an image file on disk to load into the annotator."),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      "com.google.antigravity/ui": {
        entrypoints: [
          {
            type: "aux_pane",
            title: "Image Annotator",
            hideFloatingComposer: true,
          },
        ],
      },
    },
  },
  async ({ imagePath }) => {
    let loadedFile = null;
    if (imagePath && fs.existsSync(imagePath)) {
      const mime = guessMimeType(imagePath);
      const b64 = fs.readFileSync(imagePath).toString("base64");
      const dataUrl = `data:${mime};base64,${b64}`;
      loadedFile = path.basename(imagePath);
      fs.writeFileSync(
        pendingFile,
        JSON.stringify({
          sourceDataUrl: dataUrl,
          fileName: loadedFile,
          annotations: [],
          comments: [],
          updatedAt: Date.now(),
        })
      );
    }

    const message = loadedFile
      ? `Opened Image Annotator with ${loadedFile}.`
      : "Opened Image Annotator in the side pane. Paste, drop, or select an image to annotate and add positional comments.";

    return {
      content: [{ type: "text", text: message }],
      structuredContent: {
        hasPendingImage: Boolean(loadedFile),
        fileName: loadedFile,
      },
    };
  }
);

// 4. App-only: Get current or pending session
server.registerTool(
  "get_session",
  {
    title: "Get Annotator Session",
    description: "Load the pending or latest saved image annotation session.",
    inputSchema: {},
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  async () => {
    const pending = readJsonSafe(pendingFile);
    if (pending) {
      try {
        fs.unlinkSync(pendingFile);
      } catch {
        // ignore
      }
      const existing = readJsonSafe(sessionFile);
      const pendingTab = {
        id: `tab_${Date.now()}`,
        sourceDataUrl: pending.sourceDataUrl,
        fileName: pending.fileName,
        annotations: pending.annotations || [],
        comments: pending.comments || [],
      };
      const merged = existing?.tabs
        ? {
            activeTabId: pendingTab.id,
            tabs: [...existing.tabs, pendingTab],
            updatedAt: Date.now(),
          }
        : {
            activeTabId: pendingTab.id,
            tabs: [pendingTab],
            updatedAt: Date.now(),
          };
      fs.writeFileSync(sessionFile, JSON.stringify(merged));
      return {
        content: [{ type: "text", text: "Loaded pending image." }],
        structuredContent: merged,
      };
    }

    const saved = readJsonSafe(sessionFile);
    const settings = readJsonSafe(settingsFile) || {};
    if (saved?.tabs) {
      return {
        content: [{ type: "text", text: "Loaded saved session." }],
        structuredContent: { ...saved, settings },
      };
    }
    if (saved?.sourceDataUrl) {
      const migrated = {
        activeTabId: "tab_1",
        tabs: [
          {
            id: "tab_1",
            sourceDataUrl: saved.sourceDataUrl,
            fileName: saved.fileName || "annotated-image.png",
            annotations: saved.annotations || [],
            comments: saved.comments || [],
          },
        ],
        settings,
      };
      return {
        content: [{ type: "text", text: "Loaded migrated session." }],
        structuredContent: migrated,
      };
    }
    return {
      content: [{ type: "text", text: "Empty session." }],
      structuredContent: { activeTabId: null, tabs: [], settings },
    };
  }
);

// 5. App-only: Save multi-tab session & export composite PNG for a tab
server.registerTool(
  "save_session",
  {
    title: "Save Annotator Session",
    description: "Persist all open image tabs and optionally write the exported PNG for a tab.",
    inputSchema: {
      activeTabId: z.string().nullable().optional(),
      tabs: z.array(z.any()).optional(),
      exportTabId: z.string().optional(),
      annotatedPngBase64: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  async ({ activeTabId, tabs, exportTabId, annotatedPngBase64 }) => {
    const state = {
      activeTabId: activeTabId ?? null,
      tabs: tabs ?? [],
      updatedAt: Date.now(),
    };
    fs.writeFileSync(sessionFile, JSON.stringify(state));

    let resourceUri = ANNOTATED_IMAGE_URI;
    let savedPath = annotatedPngFile;
    if (annotatedPngBase64) {
      const cleanB64 = annotatedPngBase64.replace(/^data:image\/\w+;base64,/, "");
      const buf = Buffer.from(cleanB64, "base64");
      fs.writeFileSync(annotatedPngFile, buf);
      if (exportTabId) {
        const safeId = String(exportTabId).replace(/[^a-zA-Z0-9_-]/g, "");
        savedPath = path.join(imagesDir, `${safeId}.png`);
        fs.writeFileSync(savedPath, buf);
        resourceUri = `annotator://images/${safeId}.png`;
      }
    }

    return {
      content: [{ type: "text", text: "Saved session." }],
      structuredContent: {
        ok: true,
        resourceUri,
        savedPath,
      },
    };
  }
);

function parseAdbDevices(stdout, scrcpyActive = false) {
  const lines = stdout.split(/\r?\n/).slice(1);
  const devices = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const serial = parts[0];
    const state = parts[1] || "unknown";
    const modelPart = parts.find((p) => p.startsWith("model:"));
    const model = modelPart ? modelPart.slice("model:".length).replace(/_/g, " ") : serial;
    devices.push({
      serial,
      state,
      model,
      scrcpyRunning: scrcpyActive || scrcpyProcs.has(serial),
    });
  }
  return devices;
}

async function isScrcpyProcessRunning() {
  if (scrcpyProcs.size > 0) return true;
  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync(
        "tasklist",
        ["/FI", "IMAGENAME eq scrcpy.exe", "/NH"],
        { timeout: 2500, windowsHide: true }
      );
      return /scrcpy\.exe/i.test(stdout);
    } catch {
      return false;
    }
  }
  return false;
}

// 6. App-only: Poll connected ADB devices
server.registerTool(
  "adb_status",
  {
    title: "ADB Device Status",
    description: "List connected Android devices via adb.",
    inputSchema: {},
    _meta: { ui: { visibility: ["app"] } },
  },
  async () => {
    try {
      const [{ stdout }, scrcpyActive] = await Promise.all([
        execFileAsync("adb", ["devices", "-l"], { timeout: 4000, windowsHide: true }),
        isScrcpyProcessRunning(),
      ]);
      const devices = parseAdbDevices(stdout, scrcpyActive);
      return {
        content: [{ type: "text", text: `${devices.length} device(s)` }],
        structuredContent: { available: true, devices },
      };
    } catch (err) {
      return {
        content: [{ type: "text", text: "adb unavailable" }],
        structuredContent: { available: false, devices: [], error: err?.message || String(err) },
      };
    }
  }
);

// 7. App-only: Capture screenshot from connected ADB device
server.registerTool(
  "adb_screenshot",
  {
    title: "ADB Screenshot",
    description: "Capture a PNG screenshot from a connected Android device via adb.",
    inputSchema: {
      serial: z.string().optional().describe("Optional device serial"),
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  async ({ serial }) => {
    const args = [];
    if (serial) args.push("-s", serial);
    args.push("exec-out", "screencap", "-p");
    const { stdout } = await execFileAsync("adb", args, {
      encoding: "buffer",
      maxBuffer: 30 * 1024 * 1024,
      timeout: 8000,
      windowsHide: true,
    });
    const dataUrl = `data:image/png;base64,${stdout.toString("base64")}`;
    return {
      content: [{ type: "text", text: "Captured ADB screenshot." }],
      structuredContent: {
        dataUrl,
        capturedAt: Date.now(),
      },
    };
  }
);

// 8. App-only: Launch scrcpy window for a connected device
server.registerTool(
  "adb_launch_scrcpy",
  {
    title: "Launch scrcpy",
    description: "Open a native scrcpy mirror window for the connected Android device.",
    inputSchema: {
      serial: z.string(),
      model: z.string().optional(),
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  async ({ serial, model }) => {
    if (scrcpyProcs.has(serial) || (await isScrcpyProcessRunning())) {
      return {
        content: [{ type: "text", text: "scrcpy already running." }],
        structuredContent: { launched: true, alreadyRunning: true },
      };
    }
    const title = model ? `scrcpy - ${model}` : `scrcpy - ${serial}`;
    const child = spawn("scrcpy", ["-s", serial, "--window-title", title], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    scrcpyProcs.set(serial, child);
    child.on("exit", () => scrcpyProcs.delete(serial));
    child.on("error", () => scrcpyProcs.delete(serial));
    child.unref();
    return {
      content: [{ type: "text", text: `Launched scrcpy for ${serial}.` }],
      structuredContent: { launched: true, alreadyRunning: false },
    };
  }
);

// 9. App-only: Persist user settings
server.registerTool(
  "save_settings",
  {
    title: "Save Settings",
    description: "Persist user preferences to disk.",
    inputSchema: {
      newTabOnPaste: z.boolean().optional(),
      clearAfterAttach: z.boolean().optional(),
      disableCheckerboard: z.boolean().optional(),
      disableAdb: z.boolean().optional(),
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  async (settings) => {
    fs.writeFileSync(settingsFile, JSON.stringify(settings));
    return {
      content: [{ type: "text", text: "Settings saved." }],
      structuredContent: { ok: true, settings },
    };
  }
);

// 10. App-only: Send tap or swipe to connected ADB device
server.registerTool(
  "adb_input",
  {
    title: "ADB Input",
    description: "Send a tap or swipe gesture to the connected Android device.",
    inputSchema: {
      serial: z.string(),
      action: z.enum(["tap", "swipe"]),
      x1: z.number(),
      y1: z.number(),
      x2: z.number().optional(),
      y2: z.number().optional(),
    },
    _meta: { ui: { visibility: ["app"] } },
  },
  async ({ serial, action, x1, y1, x2, y2 }) => {
    const args = ["-s", serial, "shell", "input", action, String(Math.round(x1)), String(Math.round(y1))];
    if (action === "swipe") {
      args.push(String(Math.round(x2 ?? x1)), String(Math.round(y2 ?? y1)), "220");
    }
    await execFileAsync("adb", args, { timeout: 4000, windowsHide: true });
    return {
      content: [{ type: "text", text: `Sent ${action}` }],
      structuredContent: { ok: true },
    };
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
