import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "Image Annotator", version: "1.0.0" }, {});

// State
let tabs = [];
let activeTabId = null;

let sourceImage = null;
let sourceDataUrl = null;
let fileName = "annotated-image.png";
let annotations = [];
let comments = [];
let undoStack = [];
let redoStack = [];
let currentTool = "pin";
let previousTool = "pin";
let currentColor = "#ef4444";
let currentSize = 6;
let selectedCommentId = null;
let selectedAnnotationIndex = null;
let resizingHandle = null; // { id, handle }
let zoomMode = "fit"; // "fit" or numeric scale
let panX = 0;
let panY = 0;
let spacePressed = false;
let isStagePanning = false;
let panStartClient = null;
let panStartOffset = null;

// Interaction state
let isDrawing = false;
let activeStroke = null;
let draggingPinId = null;
let draggingAnnotation = null;
let dragLastPt = null;
let pendingTextPos = null;
let cropRect = null;
let saveTimer = null;

// DOM refs
const stage = document.getElementById("stage");
const dropzone = document.getElementById("dropzone");
const canvasWrap = document.getElementById("canvas-wrap");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const fileInput = document.getElementById("file-input");
const commentsList = document.getElementById("comments-list");
const commentCount = document.getElementById("comment-count");
const statusEl = document.getElementById("status");
const btnUndo = document.getElementById("btn-undo");
const btnRedo = document.getElementById("btn-redo");
const btnClear = document.getElementById("btn-clear");
const btnLoad = document.getElementById("btn-load");
const btnChoose = document.getElementById("btn-choose");
const btnPaste = document.getElementById("btn-paste");
const btnCopy = document.getElementById("btn-copy");
const btnDownload = document.getElementById("btn-download");
const btnAttach = document.getElementById("btn-attach");
const btnSend = document.getElementById("btn-send");
const btnZoomIn = document.getElementById("btn-zoom-in");
const btnZoomOut = document.getElementById("btn-zoom-out");
const btnZoomFit = document.getElementById("btn-zoom-fit");
const cropBar = document.getElementById("crop-bar");
const cropDims = document.getElementById("crop-dims");
const btnCropApply = document.getElementById("btn-crop-apply");
const btnCropCancel = document.getElementById("btn-crop-cancel");
const textPopover = document.getElementById("text-popover");
const textInput = document.getElementById("text-input");
const textOk = document.getElementById("text-ok");
const textCancel = document.getElementById("text-cancel");
const adbBar = document.getElementById("adb-bar");
const adbDot = document.getElementById("adb-dot");
const adbDeviceSelect = document.getElementById("adb-device-select");
const adbStatusText = document.getElementById("adb-status-text");
const btnAdbLive = document.getElementById("btn-adb-live");
const btnAdbSnap = document.getElementById("btn-adb-snap");
const livePreviewWrap = document.getElementById("live-preview-wrap");
const liveImg = document.getElementById("live-img");
const tabsBar = document.getElementById("tabs-bar");
const btnNewTab = document.getElementById("btn-new-tab");
const btnCompare = document.getElementById("btn-compare");
const diffWrap = document.getElementById("diff-wrap");
const diffBar = document.getElementById("diff-bar");
const diffSelect = document.getElementById("diff-select");
const btnDiffClose = document.getElementById("btn-diff-close");
const diffImgBase = document.getElementById("diff-img-base");
const diffImgOver = document.getElementById("diff-img-over");
const diffTop = document.getElementById("diff-top");
const diffDivider = document.getElementById("diff-divider");
const customColorInput = document.getElementById("custom-color-input");
const btnSettings = document.getElementById("btn-settings");
const settingsPopover = document.getElementById("settings-popover");
const settingsBody = document.getElementById("settings-body");
const settingsTabIndicator = document.getElementById("settings-tab-indicator");
const optNewTabPaste = document.getElementById("opt-new-tab-paste");
const optClearAfterAttach = document.getElementById("opt-clear-after-attach");
const optDisableCheckerboard = document.getElementById("opt-disable-checkerboard");
const optDisableAdb = document.getElementById("opt-disable-adb");
const btnAbout = document.getElementById("btn-about");
const aboutBackdrop = document.getElementById("about-backdrop");
const btnAboutClose = document.getElementById("btn-about-close");
const aboutRepoLink = document.getElementById("about-repo-link");

// ADB state
let activeDevice = null;
let selectedAdbSerial = null;
let lastKnownConnectedSerial = null;
let isLiveMode = false;
let liveLoopTimer = null;
let latestLiveDataUrl = null;
let dragTabId = null;
let isDiffMode = false;

function setStatus(msg) {
  statusEl.textContent = msg;
}

function applyThemeContext(hostCtx) {
  if (!hostCtx) return;
  if (hostCtx.theme) applyDocumentTheme(hostCtx.theme);
  if (hostCtx.styles?.variables) applyHostStyleVariables(hostCtx.styles.variables);
}

// Register handlers BEFORE connect()
app.ontoolinput = () => setStatus("Loading...");
app.ontoolresult = async () => await loadSessionFromServer();
app.onhostcontextchanged = (hostCtx) => applyThemeContext(hostCtx);

async function init() {
  try {
    await app.connect();
    applyThemeContext(app.getHostContext());
    const caps = app.getHostCapabilities() || {};
    if (caps.updateModelContext) btnAttach.style.display = "inline-flex";
    if (caps.message) btnSend.style.display = "inline-flex";
    await loadSessionFromServer();
    startAdbPolling();
  } catch (err) {
    setStatus(`Host connection error: ${err?.message || err}`);
  }
}

function cloneState() {
  return JSON.stringify({ annotations, comments });
}

function pushHistory() {
  undoStack.push(cloneState());
  if (undoStack.length > 50) undoStack.shift();
  redoStack = [];
  updateButtons();
}

function restoreState(jsonStr) {
  const parsed = JSON.parse(jsonStr);
  annotations = parsed.annotations || [];
  comments = parsed.comments || [];
  selectedCommentId = null;
  selectedAnnotationIndex = null;
  updateButtons();
  renderCanvas();
  renderCommentsList();
  scheduleSave(true);
}

function createEmptyTab(name = "Untitled") {
  return {
    id: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    sourceDataUrl: null,
    fileName: name,
    annotations: [],
    comments: [],
    undoStack: [],
    redoStack: [],
    zoomMode: "fit",
  };
}

function syncActiveTabToArray() {
  if (!activeTabId) return;
  const tab = tabs.find((t) => t.id === activeTabId);
  if (!tab) return;
  tab.sourceDataUrl = sourceDataUrl;
  tab.fileName = fileName;
  tab.annotations = annotations;
  tab.comments = comments;
  tab.undoStack = undoStack;
  tab.redoStack = redoStack;
  tab.zoomMode = zoomMode;
}

function renderTabsBar() {
  tabsBar.querySelectorAll(".image-tab").forEach((el) => el.remove());
  tabs.forEach((tab, idx) => {
    const el = document.createElement("div");
    el.className = `image-tab${tab.id === activeTabId ? " active" : ""}`;
    el.title = `${tab.fileName || `Image ${idx + 1}`} (Middle-click to close, drag to reorder)`;
    el.draggable = true;
    el.addEventListener("dragstart", (ev) => {
      dragTabId = tab.id;
      ev.dataTransfer.effectAllowed = "move";
    });
    el.addEventListener("dragover", (ev) => {
      if (dragTabId && dragTabId !== tab.id) ev.preventDefault();
    });
    el.addEventListener("drop", (ev) => {
      ev.preventDefault();
      if (!dragTabId || dragTabId === tab.id) return;
      const fromIdx = tabs.findIndex((t) => t.id === dragTabId);
      const toIdx = tabs.findIndex((t) => t.id === tab.id);
      if (fromIdx !== -1 && toIdx !== -1) {
        const [moved] = tabs.splice(fromIdx, 1);
        tabs.splice(toIdx, 0, moved);
        renderTabsBar();
        scheduleSave(false);
      }
      dragTabId = null;
    });
    el.addEventListener("click", () => switchToTab(tab.id));
    el.addEventListener("mousedown", (ev) => {
      if (ev.button === 1) ev.preventDefault();
    });
    el.addEventListener("auxclick", (ev) => {
      if (ev.button === 1) {
        ev.preventDefault();
        ev.stopPropagation();
        closeTab(tab.id);
      }
    });

    const nameSpan = document.createElement("span");
    nameSpan.className = "image-tab-name";
    const label = tab.sourceDataUrl ? tab.fileName : `Empty ${idx + 1}`;
    nameSpan.textContent = `${idx + 1}. ${label}`;
    el.appendChild(nameSpan);

    if (tab.comments?.length > 0) {
      const badge = document.createElement("span");
      badge.className = "image-tab-badge";
      badge.textContent = String(tab.comments.length);
      el.appendChild(badge);
    }

    if (tabs.length > 1 || tab.sourceDataUrl) {
      const closeBtn = document.createElement("button");
      closeBtn.className = "image-tab-close";
      closeBtn.textContent = "×";
      closeBtn.title = "Close image tab";
      closeBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        closeTab(tab.id);
      });
      el.appendChild(closeBtn);
    }

    tabsBar.insertBefore(el, btnNewTab);
  });
}

async function switchToTab(tabId) {
  if (tabId === activeTabId) return;
  closeDiffMode();
  syncActiveTabToArray();
  const target = tabs.find((t) => t.id === tabId);
  if (!target) return;

  activeTabId = target.id;
  sourceDataUrl = target.sourceDataUrl;
  fileName = target.fileName || "annotated-image.png";
  annotations = target.annotations || [];
  comments = target.comments || [];
  undoStack = target.undoStack || [];
  redoStack = target.redoStack || [];
  zoomMode = target.zoomMode || "fit";
  selectedCommentId = null;
  selectedAnnotationIndex = null;

  if (sourceDataUrl) {
    await loadImageFromDataUrl(sourceDataUrl, false);
    setStatus(`${fileName} (${sourceImage.naturalWidth}×${sourceImage.naturalHeight})`);
  } else {
    sourceImage = null;
    stopLiveMode();
    canvasWrap.style.display = "none";
    dropzone.style.display = "block";
    setStatus("");
    updateButtons();
    renderCommentsList();
  }
  renderTabsBar();
}

async function closeTab(tabId) {
  const idx = tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return;

  if (tabs.length === 1) {
    const fresh = createEmptyTab();
    tabs = [fresh];
    activeTabId = null;
    await switchToTab(fresh.id);
    scheduleSave(false);
    setStatus("");
    return;
  }

  tabs.splice(idx, 1);
  if (activeTabId === tabId) {
    const next = tabs[Math.max(0, idx - 1)];
    activeTabId = null;
    await switchToTab(next.id);
  } else {
    renderTabsBar();
  }
  scheduleSave(false);
}

btnNewTab.addEventListener("click", async () => {
  syncActiveTabToArray();
  const newTab = createEmptyTab();
  tabs.push(newTab);
  await switchToTab(newTab.id);
  setStatus("");
});

function applySavedSettings(s = {}) {
  optNewTabPaste.checked = Boolean(s.newTabOnPaste);
  optClearAfterAttach.checked = Boolean(s.clearAfterAttach);
  optDisableCheckerboard.checked = Boolean(s.disableCheckerboard);
  optDisableAdb.checked = Boolean(s.disableAdb);
  stage.classList.toggle("no-checkerboard", optDisableCheckerboard.checked);
}

async function saveSettingsToServer() {
  try {
    await app.callServerTool({
      name: "save_settings",
      arguments: {
        newTabOnPaste: optNewTabPaste.checked,
        clearAfterAttach: optClearAfterAttach.checked,
        disableCheckerboard: optDisableCheckerboard.checked,
        disableAdb: optDisableAdb.checked,
      },
    });
  } catch {
    // ignore
  }
}

async function loadSessionFromServer() {
  try {
    const res = await app.callServerTool({ name: "get_session", arguments: {} });
    const data = res?.structuredContent;
    if (data?.settings) applySavedSettings(data.settings);
    if (Array.isArray(data?.tabs) && data.tabs.length > 0) {
      tabs = data.tabs.map((t) => ({
        ...createEmptyTab(t.fileName),
        ...t,
        annotations: Array.isArray(t.annotations) ? t.annotations : [],
        comments: Array.isArray(t.comments) ? t.comments : [],
      }));
      const targetId =
        data.activeTabId && tabs.some((t) => t.id === data.activeTabId)
          ? data.activeTabId
          : tabs[0].id;
      activeTabId = null;
      await switchToTab(targetId);
    } else {
      const first = createEmptyTab();
      tabs = [first];
      activeTabId = first.id;
      renderTabsBar();
      renderCommentsList();
      setStatus("");
    }
  } catch {
    const first = createEmptyTab();
    tabs = [first];
    activeTabId = first.id;
    renderTabsBar();
    renderCommentsList();
    setStatus("");
  }
}

function scheduleSave(includePng = false) {
  syncActiveTabToArray();
  renderTabsBar();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persistSession(includePng), 250);
}

async function persistSession(includePng = false, specificTab = null) {
  syncActiveTabToArray();
  const serializableTabs = tabs.map((t) => ({
    id: t.id,
    sourceDataUrl: t.sourceDataUrl,
    fileName: t.fileName,
    annotations: t.annotations,
    comments: t.comments,
  }));
  const target = specificTab || tabs.find((t) => t.id === activeTabId);
  try {
    const payload = {
      activeTabId,
      tabs: serializableTabs,
    };
    if (includePng && target?.sourceDataUrl) {
      payload.exportTabId = target.id;
      if (target.id === activeTabId && sourceImage) {
        payload.annotatedPngBase64 = renderExportPng();
      } else {
        payload.annotatedPngBase64 = await renderTabExportPng(target);
      }
    }
    const res = await app.callServerTool({ name: "save_session", arguments: payload });
    return res?.structuredContent || null;
  } catch {
    return null;
  }
}

function getCurrentScale() {
  if (!sourceImage) return 1;
  if (zoomMode === "fit") {
    const pad = 32;
    const availW = Math.max(120, stage.clientWidth - pad);
    const availH = Math.max(120, stage.clientHeight - pad);
    return Math.min(availW / canvas.width, availH / canvas.height, 1);
  }
  return zoomMode;
}

function applyCanvasDisplaySize() {
  if (!sourceImage) return;
  const scale = getCurrentScale();
  canvas.style.width = `${Math.round(canvas.width * scale)}px`;
  canvas.style.height = `${Math.round(canvas.height * scale)}px`;
  if (zoomMode === "fit") {
    panX = 0;
    panY = 0;
    btnZoomFit.textContent = "Fit";
  } else {
    btnZoomFit.textContent = `${Math.round(scale * 100)}%`;
  }
  canvasWrap.style.transform = `translate(${panX}px, ${panY}px)`;
}

function zoomAtPoint(nextScale, clientX, clientY) {
  if (!sourceImage) return;
  const prevScale = getCurrentScale();
  const clamped = Math.max(0.1, Math.min(6, nextScale));
  const rect = canvas.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const dx = clientX - centerX;
  const dy = clientY - centerY;
  const ratio = clamped / prevScale;
  panX += dx * (1 - ratio);
  panY += dy * (1 - ratio);
  zoomMode = clamped;
  applyCanvasDisplaySize();
}

window.addEventListener("resize", () => {
  applyCanvasDisplaySize();
  updateButtons();
});

function loadImageFromDataUrl(dataUrl, resetEdits = true) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      sourceImage = img;
      sourceDataUrl = dataUrl;
      if (resetEdits) {
        annotations = [];
        comments = [];
        undoStack = [];
        redoStack = [];
        selectedCommentId = null;
        selectedAnnotationIndex = null;
      }
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      stopLiveMode();
      dropzone.style.display = "none";
      canvasWrap.style.display = "flex";
      zoomMode = "fit";
      applyCanvasDisplaySize();
      updateButtons();
      renderCanvas();
      renderCommentsList();
      if (resetEdits) scheduleSave(true);
      resolve();
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function handleFile(file) {
  if (!file || !file.type.startsWith("image/")) return;
  fileName = file.name || "pasted-image.png";
  const reader = new FileReader();
  reader.onload = async (e) => {
    await loadImageFromDataUrl(e.target.result, true);
    setStatus(`Loaded ${fileName} (${sourceImage.naturalWidth}×${sourceImage.naturalHeight})`);
  };
  reader.readAsDataURL(file);
}

function updateButtons() {
  syncActiveTabToArray();
  const hasImg = Boolean(sourceImage);
  const loadedTabs = tabs.filter((t) => Boolean(t.sourceDataUrl));
  const anyLoaded = loadedTabs.length > 0;
  btnCopy.disabled = !hasImg;
  btnDownload.disabled = !hasImg;
  btnAttach.disabled = !anyLoaded;
  btnSend.disabled = !anyLoaded;
  btnCompare.style.display = loadedTabs.length >= 2 ? "inline-flex" : "none";
  const isNarrow = window.innerWidth <= 540;
  btnAttach.textContent =
    loadedTabs.length > 1
      ? (isNarrow ? `Attach All (${loadedTabs.length})` : `Attach all ${loadedTabs.length} images to Next Message`)
      : (isNarrow ? "Attach" : "Attach to Next Message");
  btnUndo.disabled = undoStack.length === 0;
  btnRedo.disabled = redoStack.length === 0;
  btnClear.disabled = !hasImg || (annotations.length === 0 && comments.length === 0);
}

function getCanvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scaleX)),
    y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scaleY)),
  };
}

function drawBlurRegion(targetCtx, item) {
  if (!sourceImage) return;
  const x = Math.min(item.x1, item.x2);
  const y = Math.min(item.y1, item.y2);
  const w = Math.abs(item.x2 - item.x1);
  const h = Math.abs(item.y2 - item.y1);
  if (w < 4 || h < 4) return;

  const pixelSize = Math.max(8, Math.round(Math.min(w, h) / 10));
  const smallW = Math.max(1, Math.round(w / pixelSize));
  const smallH = Math.max(1, Math.round(h / pixelSize));

  const tmp = document.createElement("canvas");
  tmp.width = smallW;
  tmp.height = smallH;
  const tCtx = tmp.getContext("2d");
  tCtx.drawImage(sourceImage, x, y, w, h, 0, 0, smallW, smallH);

  targetCtx.save();
  targetCtx.imageSmoothingEnabled = false;
  targetCtx.drawImage(tmp, 0, 0, smallW, smallH, x, y, w, h);
  targetCtx.restore();
}

function drawAnnotation(targetCtx, item, scaleFactor = 1, isSelected = false) {
  if (item.type === "blur") {
    drawBlurRegion(targetCtx, item);
    if (isSelected) {
      targetCtx.save();
      targetCtx.strokeStyle = "#3b82f6";
      targetCtx.lineWidth = 2 * scaleFactor;
      targetCtx.setLineDash([6 * scaleFactor, 4 * scaleFactor]);
      targetCtx.strokeRect(item.x1, item.y1, item.x2 - item.x1, item.y2 - item.y1);
      targetCtx.restore();
    }
    return;
  }

  targetCtx.save();
  targetCtx.strokeStyle = item.color;
  targetCtx.fillStyle = item.color;
  targetCtx.lineCap = "round";
  targetCtx.lineJoin = "round";
  const lw = (item.size || 6) * scaleFactor;

  if (item.type === "pen" || item.type === "highlight") {
    if (item.type === "highlight") {
      targetCtx.globalAlpha = 0.35;
      targetCtx.lineWidth = lw * 2.5;
    } else {
      targetCtx.lineWidth = lw;
    }
    const pts = item.points || [];
    if (pts.length > 0) {
      targetCtx.beginPath();
      targetCtx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) targetCtx.lineTo(pts[i].x, pts[i].y);
      targetCtx.stroke();
    }
  } else if (item.type === "rect") {
    targetCtx.lineWidth = lw;
    targetCtx.strokeRect(item.x1, item.y1, item.x2 - item.x1, item.y2 - item.y1);
  } else if (item.type === "circle") {
    targetCtx.lineWidth = lw;
    const cx = (item.x1 + item.x2) / 2;
    const cy = (item.y1 + item.y2) / 2;
    const rx = Math.abs(item.x2 - item.x1) / 2;
    const ry = Math.abs(item.y2 - item.y1) / 2;
    targetCtx.beginPath();
    targetCtx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    targetCtx.stroke();
  } else if (item.type === "arrow") {
    targetCtx.lineWidth = lw;
    const headLen = Math.max(14 * scaleFactor, lw * 3);
    const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1);
    targetCtx.beginPath();
    targetCtx.moveTo(item.x1, item.y1);
    targetCtx.lineTo(item.x2, item.y2);
    targetCtx.stroke();

    targetCtx.beginPath();
    targetCtx.moveTo(item.x2, item.y2);
    targetCtx.lineTo(
      item.x2 - headLen * Math.cos(angle - Math.PI / 6),
      item.y2 - headLen * Math.sin(angle - Math.PI / 6)
    );
    targetCtx.lineTo(
      item.x2 - headLen * Math.cos(angle + Math.PI / 6),
      item.y2 - headLen * Math.sin(angle + Math.PI / 6)
    );
    targetCtx.closePath();
    targetCtx.fill();
  } else if (item.type === "loupe") {
    if (!sourceImage) return;
    const r = Math.max(20, Math.hypot(item.x2 - item.x1, item.y2 - item.y1));
    const zoom = 2.2;
    const srcSize = (r * 2) / zoom;
    targetCtx.save();
    targetCtx.shadowColor = "rgba(0,0,0,0.45)";
    targetCtx.shadowBlur = 14 * scaleFactor;
    targetCtx.beginPath();
    targetCtx.arc(item.x1, item.y1, r, 0, Math.PI * 2);
    targetCtx.fillStyle = "#000000";
    targetCtx.fill();
    targetCtx.clip();
    targetCtx.drawImage(
      sourceImage,
      item.x1 - srcSize / 2,
      item.y1 - srcSize / 2,
      srcSize,
      srcSize,
      item.x1 - r,
      item.y1 - r,
      r * 2,
      r * 2
    );
    targetCtx.restore();

    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.arc(item.x1, item.y1, r, 0, Math.PI * 2);
    targetCtx.lineWidth = Math.max(3, lw * 0.7);
    targetCtx.strokeStyle = item.color || "#3b82f6";
    targetCtx.stroke();
    targetCtx.restore();
  } else if (item.type === "text") {
    const fontSize = Math.max(18 * scaleFactor, lw * 3.5);
    targetCtx.font = `700 ${fontSize}px system-ui, sans-serif`;
    targetCtx.lineWidth = Math.max(3, fontSize * 0.14);
    targetCtx.strokeStyle = item.color === "#111827" ? "#ffffff" : "#000000";
    targetCtx.strokeText(item.text, item.x, item.y);
    targetCtx.fillText(item.text, item.x, item.y);
  }

  if (isSelected) {
    const box = getAnnotationBounds(item, scaleFactor);
    if (box) {
      targetCtx.globalAlpha = 1;
      targetCtx.strokeStyle = "#3b82f6";
      targetCtx.lineWidth = 2 * scaleFactor;
      targetCtx.setLineDash([6 * scaleFactor, 4 * scaleFactor]);
      targetCtx.strokeRect(box.x - 6, box.y - 6, box.w + 12, box.h + 12);
    }
  }
  targetCtx.restore();
}

function getAnnotationBounds(item, scaleFactor = 1) {
  if (item.type === "pen" || item.type === "highlight") {
    const pts = item.points || [];
    if (!pts.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
  if (item.type === "loupe") {
    const r = Math.max(20, Math.hypot(item.x2 - item.x1, item.y2 - item.y1));
    return { x: item.x1 - r, y: item.y1 - r, w: r * 2, h: r * 2 };
  }
  if (item.type === "text") {
    const lw = (item.size || 6) * scaleFactor;
    const fontSize = Math.max(18 * scaleFactor, lw * 3.5);
    ctx.font = `700 ${fontSize}px system-ui, sans-serif`;
    const w = ctx.measureText(item.text).width;
    return { x: item.x, y: item.y - fontSize, w, h: fontSize * 1.15 };
  }
  const x = Math.min(item.x1, item.x2);
  const y = Math.min(item.y1, item.y2);
  return { x, y, w: Math.abs(item.x2 - item.x1), h: Math.abs(item.y2 - item.y1) };
}

function moveAnnotation(item, dx, dy) {
  if (item.type === "pen" || item.type === "highlight") {
    item.points = item.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  } else if (item.type === "text") {
    item.x += dx;
    item.y += dy;
  } else {
    item.x1 += dx;
    item.y1 += dy;
    item.x2 += dx;
    item.y2 += dy;
  }
}

function getCommentHandles(item) {
  const kind = item.kind || "pin";
  if (kind === "rect") {
    return [
      { key: "nw", x: Math.min(item.x1, item.x2), y: Math.min(item.y1, item.y2) },
      { key: "ne", x: Math.max(item.x1, item.x2), y: Math.min(item.y1, item.y2) },
      { key: "sw", x: Math.min(item.x1, item.x2), y: Math.max(item.y1, item.y2) },
      { key: "se", x: Math.max(item.x1, item.x2), y: Math.max(item.y1, item.y2) },
    ];
  }
  if (kind === "arrow") {
    return [
      { key: "p1", x: item.x1, y: item.y1 },
      { key: "p2", x: item.x2, y: item.y2 },
    ];
  }
  return [];
}

function drawHandles(targetCtx, item, scaleFactor = 1) {
  const handles = getCommentHandles(item);
  if (!handles.length) return;
  const r = 6 * scaleFactor;
  targetCtx.save();
  for (const h of handles) {
    targetCtx.beginPath();
    targetCtx.arc(h.x, h.y, r, 0, Math.PI * 2);
    targetCtx.fillStyle = "#ffffff";
    targetCtx.fill();
    targetCtx.lineWidth = 2 * scaleFactor;
    targetCtx.strokeStyle = "#3b82f6";
    targetCtx.stroke();
  }
  targetCtx.restore();
}

function findHitHandle(pt) {
  if (!selectedCommentId || currentTool !== "select") return null;
  const item = comments.find((c) => c.id === selectedCommentId);
  if (!item) return null;
  const scaleFactor = Math.max(1, Math.min(canvas.width, canvas.height) / 720);
  const hitR = 14 * scaleFactor;
  for (const h of getCommentHandles(item)) {
    if (Math.hypot(pt.x - h.x, pt.y - h.y) <= hitR) {
      return { id: item.id, handle: h.key };
    }
  }
  return null;
}

function applyHandleDrag(item, handleKey, pt) {
  if (item.kind === "arrow") {
    if (handleKey === "p1") { item.x1 = pt.x; item.y1 = pt.y; }
    else { item.x2 = pt.x; item.y2 = pt.y; }
    return;
  }
  if (item.kind === "rect") {
    const minX = Math.min(item.x1, item.x2);
    const maxX = Math.max(item.x1, item.x2);
    const minY = Math.min(item.y1, item.y2);
    const maxY = Math.max(item.y1, item.y2);
    if (handleKey === "nw") { item.x1 = pt.x; item.y1 = pt.y; item.x2 = maxX; item.y2 = maxY; }
    else if (handleKey === "ne") { item.x1 = minX; item.y1 = pt.y; item.x2 = pt.x; item.y2 = maxY; }
    else if (handleKey === "sw") { item.x1 = pt.x; item.y1 = minY; item.x2 = maxX; item.y2 = pt.y; }
    else if (handleKey === "se") { item.x1 = minX; item.y1 = minY; item.x2 = pt.x; item.y2 = pt.y; }
  }
}

function sampleColorAt(pt) {
  if (!sourceImage) return null;
  const off = document.createElement("canvas");
  off.width = canvas.width;
  off.height = canvas.height;
  const oCtx = off.getContext("2d");
  oCtx.drawImage(sourceImage, 0, 0);
  const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(pt.x)));
  const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(pt.y)));
  const [r, g, b] = oCtx.getImageData(px, py, 1, 1).data;
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function drawBadge(targetCtx, x, y, label, color, isSelected, scaleFactor = 1) {
  const r = 15 * scaleFactor;
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.arc(x, y, r, 0, Math.PI * 2);
  targetCtx.fillStyle = isSelected ? "#3b82f6" : (color || "#ef4444");
  targetCtx.fill();
  targetCtx.lineWidth = 3 * scaleFactor;
  targetCtx.strokeStyle = "#ffffff";
  targetCtx.stroke();

  targetCtx.fillStyle = "#ffffff";
  targetCtx.font = `700 ${13 * scaleFactor}px system-ui, sans-serif`;
  targetCtx.textAlign = "center";
  targetCtx.textBaseline = "alphabetic";
  const m = targetCtx.measureText(label);
  const ascent = m.actualBoundingBoxAscent ?? 9 * scaleFactor;
  const descent = m.actualBoundingBoxDescent ?? 0;
  targetCtx.fillText(label, x, y + (ascent - descent) / 2);
  targetCtx.restore();
}

function drawPin(targetCtx, item, index, isSelected, scaleFactor = 1) {
  const kind = item.kind || "pin";
  if (kind === "rect") {
    drawAnnotation(targetCtx, { ...item, type: "rect" }, scaleFactor, isSelected);
    const bx = Math.min(item.x1, item.x2);
    const by = Math.min(item.y1, item.y2);
    drawBadge(targetCtx, bx, by, String(index + 1), item.color, isSelected, scaleFactor);
    if (isSelected && currentTool === "select") drawHandles(targetCtx, item, scaleFactor);
    return;
  }
  if (kind === "arrow") {
    drawAnnotation(targetCtx, { ...item, type: "arrow" }, scaleFactor, isSelected);
    const mx = (item.x1 + item.x2) / 2;
    const my = (item.y1 + item.y2) / 2;
    drawBadge(targetCtx, mx, my, String(index + 1), item.color, isSelected, scaleFactor);
    if (isSelected && currentTool === "select") drawHandles(targetCtx, item, scaleFactor);
    return;
  }
  drawBadge(targetCtx, item.x, item.y, String(index + 1), item.color, isSelected, scaleFactor);
}

function renderCanvasTo(targetCtx, width, height, showUiOverlays = true) {
  if (!sourceImage) return;
  targetCtx.clearRect(0, 0, width, height);
  targetCtx.drawImage(sourceImage, 0, 0, width, height);

  const scaleFactor = Math.max(1, Math.min(width, height) / 720);
  annotations.forEach((item, idx) => {
    const isSel = showUiOverlays && idx === selectedAnnotationIndex;
    drawAnnotation(targetCtx, item, scaleFactor, isSel);
  });
  if (activeStroke) {
    drawAnnotation(targetCtx, activeStroke, scaleFactor, false);
  }
  comments.forEach((pin, idx) => {
    drawPin(targetCtx, pin, idx, showUiOverlays && pin.id === selectedCommentId, scaleFactor);
  });

  if (showUiOverlays && currentTool === "crop" && cropRect) {
    const x = Math.min(cropRect.x1, cropRect.x2);
    const y = Math.min(cropRect.y1, cropRect.y2);
    const w = Math.abs(cropRect.x2 - cropRect.x1);
    const h = Math.abs(cropRect.y2 - cropRect.y1);
    targetCtx.save();
    targetCtx.fillStyle = "rgba(0,0,0,0.45)";
    targetCtx.fillRect(0, 0, width, y);
    targetCtx.fillRect(0, y + h, width, height - (y + h));
    targetCtx.fillRect(0, y, x, h);
    targetCtx.fillRect(x + w, y, width - (x + w), h);
    targetCtx.strokeStyle = "#3b82f6";
    targetCtx.lineWidth = 2 * scaleFactor;
    targetCtx.strokeRect(x, y, w, h);
    targetCtx.restore();
  }
}

function renderCanvas() {
  renderCanvasTo(ctx, canvas.width, canvas.height, true);
}

function renderExportPng() {
  const off = document.createElement("canvas");
  off.width = canvas.width;
  off.height = canvas.height;
  renderCanvasTo(off.getContext("2d"), off.width, off.height, false);
  return off.toDataURL("image/png");
}

function renderTabExportPng(tab) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const off = document.createElement("canvas");
      off.width = img.naturalWidth;
      off.height = img.naturalHeight;
      const offCtx = off.getContext("2d");
      offCtx.drawImage(img, 0, 0);
      const scaleFactor = Math.max(1, Math.min(off.width, off.height) / 720);
      (tab.annotations || []).forEach((item) => drawAnnotation(offCtx, item, scaleFactor, false));
      (tab.comments || []).forEach((pin, idx) => drawPin(offCtx, pin, idx, false, scaleFactor));
      resolve(off.toDataURL("image/png"));
    };
    img.onerror = () => resolve(null);
    img.src = tab.sourceDataUrl;
  });
}

function moveCommentItem(item, dx, dy) {
  if (item.kind === "rect" || item.kind === "arrow") {
    item.x1 += dx;
    item.y1 += dy;
    item.x2 += dx;
    item.y2 += dy;
  } else {
    item.x += dx;
    item.y += dy;
  }
}

function findHitPin(pt) {
  const scaleFactor = Math.max(1, Math.min(canvas.width, canvas.height) / 720);
  const hitR = 20 * scaleFactor;
  for (let i = comments.length - 1; i >= 0; i--) {
    const p = comments[i];
    const kind = p.kind || "pin";
    if (kind === "rect") {
      const x = Math.min(p.x1, p.x2);
      const y = Math.min(p.y1, p.y2);
      const w = Math.abs(p.x2 - p.x1);
      const h = Math.abs(p.y2 - p.y1);
      if (pt.x >= x - hitR && pt.x <= x + w + hitR && pt.y >= y - hitR && pt.y <= y + h + hitR) {
        return p;
      }
    } else if (kind === "arrow") {
      const dx1 = pt.x - p.x1;
      const dy1 = pt.y - p.y1;
      if (dx1 * dx1 + dy1 * dy1 <= hitR * hitR) return p;
      const minX = Math.min(p.x1, p.x2) - hitR;
      const maxX = Math.max(p.x1, p.x2) + hitR;
      const minY = Math.min(p.y1, p.y2) - hitR;
      const maxY = Math.max(p.y1, p.y2) + hitR;
      if (pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY) return p;
    } else {
      const dx = pt.x - p.x;
      const dy = pt.y - p.y;
      if (dx * dx + dy * dy <= hitR * hitR) return p;
    }
  }
  return null;
}

function findHitAnnotation(pt) {
  const scaleFactor = Math.max(1, Math.min(canvas.width, canvas.height) / 720);
  const pad = 12 * scaleFactor;
  for (let i = annotations.length - 1; i >= 0; i--) {
    const b = getAnnotationBounds(annotations[i], scaleFactor);
    if (!b) continue;
    if (pt.x >= b.x - pad && pt.x <= b.x + b.w + pad && pt.y >= b.y - pad && pt.y <= b.y + b.h + pad) {
      return i;
    }
  }
  return null;
}

function focusCommentTextarea(pinId) {
  const tryFocus = () => {
    const ta = commentsList.querySelector(`textarea[data-pin-id="${pinId}"]`);
    if (ta) {
      ta.scrollIntoView({ block: "nearest" });
      ta.focus();
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
    }
  };
  requestAnimationFrame(() => {
    tryFocus();
    setTimeout(tryFocus, 30);
  });
}

function renderCommentsList() {
  commentCount.textContent = String(comments.length);
  const panel = commentsList.closest(".comments-panel");
  if (panel) panel.classList.toggle("is-empty", comments.length === 0);
  if (comments.length === 0) {
    commentsList.innerHTML =
      `<div class="comment-empty">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
          <path d="M12 7v6M9 10h6"/>
        </svg>
        <div>Use <strong>Pin</strong>, <strong>Box</strong>, or <strong>Arrow</strong> on the image to add positional comments.</div>
      </div>`;
    return;
  }

  commentsList.innerHTML = "";
  comments.forEach((pin, idx) => {
    const kind = pin.kind || "pin";
    let kindText = "Pin";
    let coordTooltip = "";
    if (kind === "rect") {
      kindText = "Area";
      const x1 = ((Math.min(pin.x1, pin.x2) / canvas.width) * 100).toFixed(0);
      const y1 = ((Math.min(pin.y1, pin.y2) / canvas.height) * 100).toFixed(0);
      const x2 = ((Math.max(pin.x1, pin.x2) / canvas.width) * 100).toFixed(0);
      const y2 = ((Math.max(pin.y1, pin.y2) / canvas.height) * 100).toFixed(0);
      coordTooltip = `Area (${x1}%, ${y1}%) – (${x2}%, ${y2}%)`;
    } else if (kind === "arrow") {
      kindText = "Arrow";
      const x1 = ((pin.x1 / canvas.width) * 100).toFixed(0);
      const y1 = ((pin.y1 / canvas.height) * 100).toFixed(0);
      const x2 = ((pin.x2 / canvas.width) * 100).toFixed(0);
      const y2 = ((pin.y2 / canvas.height) * 100).toFixed(0);
      coordTooltip = `Arrow (${x1}%, ${y1}%) → (${x2}%, ${y2}%)`;
    } else {
      const xPct = ((pin.x / canvas.width) * 100).toFixed(1);
      const yPct = ((pin.y / canvas.height) * 100).toFixed(1);
      coordTooltip = `Pin at (${xPct}%, ${yPct}%)`;
    }

    const card = document.createElement("div");
    card.className = `comment-card${pin.id === selectedCommentId ? " selected" : ""}`;
    card.title = coordTooltip;
    card.addEventListener("click", () => {
      selectedCommentId = pin.id;
      selectedAnnotationIndex = null;
      renderCanvas();
      renderCommentsList();
      focusCommentTextarea(pin.id);
    });

    const head = document.createElement("div");
    head.className = "comment-card-head";

    const left = document.createElement("div");
    left.style.display = "flex";
    left.style.alignItems = "center";
    left.style.gap = "6px";

    const badge = document.createElement("span");
    badge.className = "pin-badge";
    badge.style.background = pin.color || "#ef4444";
    badge.textContent = String(idx + 1);

    const kindEl = document.createElement("span");
    kindEl.className = "comment-kind";
    kindEl.textContent = kindText;

    left.appendChild(badge);
    left.appendChild(kindEl);

    const delBtn = document.createElement("button");
    delBtn.className = "comment-del";
    delBtn.textContent = "×";
    delBtn.title = "Delete comment";
    delBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      pushHistory();
      comments = comments.filter((c) => c.id !== pin.id);
      if (selectedCommentId === pin.id) selectedCommentId = null;
      updateButtons();
      renderCanvas();
      renderCommentsList();
      scheduleSave(true);
    });

    head.appendChild(left);
    head.appendChild(delBtn);

    const ta = document.createElement("textarea");
    ta.rows = 1;
    ta.placeholder = "Add a comment...";
    ta.value = pin.text || "";
    ta.dataset.pinId = pin.id;
    const autoResize = () => {
      ta.style.height = "auto";
      ta.style.height = `${ta.scrollHeight}px`;
    };
    ta.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (selectedCommentId !== pin.id) {
        selectedCommentId = pin.id;
        renderCanvas();
      }
    });
    ta.addEventListener("input", (ev) => {
      pin.text = ev.target.value;
      autoResize();
      scheduleSave(false);
    });

    card.appendChild(head);
    card.appendChild(ta);
    commentsList.appendChild(card);
    autoResize();
  });
}

function formatAllTabsSummary(loadedTabs) {
  const sections = loadedTabs.map((tab, tabIdx) => {
    const tComments = tab.comments || [];
    const header =
      loadedTabs.length > 1
        ? `## Image ${tabIdx + 1}: ${tab.fileName}`
        : `Annotated image: ${tab.fileName} (${canvas.width}×${canvas.height}px)`;
    const lines = [header];
    if (tComments.length > 0) {
      lines.push("Positional comments:");
      tComments.forEach((pin, idx) => {
        const kind = pin.kind || "pin";
        const body = (pin.text || "").trim() || "(no comment text)";
        const isCur = tab.id === activeTabId;
        if (kind === "rect") {
          const x1 = Math.round(Math.min(pin.x1, pin.x2));
          const y1 = Math.round(Math.min(pin.y1, pin.y2));
          const x2 = Math.round(Math.max(pin.x1, pin.x2));
          const y2 = Math.round(Math.max(pin.y1, pin.y2));
          const pct = isCur
            ? `(${((x1 / canvas.width) * 100).toFixed(1)}%, ${((y1 / canvas.height) * 100).toFixed(1)}%)–(${((x2 / canvas.width) * 100).toFixed(1)}%, ${((y2 / canvas.height) * 100).toFixed(1)}%) `
            : "";
          lines.push(`#${idx + 1} [Area ${pct}${x2 - x1}×${y2 - y1}px]: ${body}`);
        } else if (kind === "arrow") {
          const x1 = Math.round(pin.x1);
          const y1 = Math.round(pin.y1);
          const x2 = Math.round(pin.x2);
          const y2 = Math.round(pin.y2);
          const pct = isCur
            ? `(${((x1 / canvas.width) * 100).toFixed(1)}%, ${((y1 / canvas.height) * 100).toFixed(1)}%)→(${((x2 / canvas.width) * 100).toFixed(1)}%, ${((y2 / canvas.height) * 100).toFixed(1)}%) `
            : "";
          lines.push(`#${idx + 1} [Arrow ${pct}[${x1},${y1}]→[${x2},${y2}]]: ${body}`);
        } else {
          const xPct = isCur ? ((pin.x / canvas.width) * 100).toFixed(1) : null;
          const yPct = isCur ? ((pin.y / canvas.height) * 100).toFixed(1) : null;
          const px = Math.round(pin.x);
          const py = Math.round(pin.y);
          const coordStr = xPct !== null ? `(${xPct}%, ${yPct}%) [${px}px, ${py}px]` : `[${px}px, ${py}px]`;
          lines.push(`#${idx + 1} at ${coordStr}: ${body}`);
        }
      });
    } else {
      lines.push("Visual annotations added directly on the image.");
    }
    return lines.join("\n");
  });
  return sections.join("\n\n");
}

function selectTool(tool) {
  if (tool !== "eyedropper" && currentTool !== "eyedropper") {
    previousTool = currentTool;
  } else if (tool === "eyedropper" && currentTool !== "eyedropper") {
    previousTool = currentTool;
  }
  currentTool = tool;
  document
    .querySelectorAll("#tool-buttons button")
    .forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  cropBar.style.display = tool === "crop" && sourceImage ? "flex" : "none";
  if (tool !== "crop") {
    cropRect = null;
    btnCropApply.disabled = true;
    cropDims.textContent = "Drag to select crop area";
  }
  renderCanvas();
}

// Canvas pointer events
canvas.addEventListener("pointerdown", (e) => {
  if (!sourceImage) return;
  if (spacePressed || e.button === 1) return;
  const pt = getCanvasPoint(e);

  if (currentTool === "crop") {
    isDrawing = true;
    cropRect = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
    canvas.setPointerCapture(e.pointerId);
    renderCanvas();
    return;
  }

  if (currentTool === "eyedropper") {
    const hex = sampleColorAt(pt);
    if (hex) {
      currentColor = hex;
      customColorInput.value = hex;
      document.querySelectorAll("#color-swatches button").forEach((b) => b.classList.remove("active"));
      setStatus(`Sampled ${hex}`);
    }
    selectTool(previousTool || "pin");
    return;
  }

  if (currentTool === "select") {
    const hitH = findHitHandle(pt);
    if (hitH) {
      pushHistory();
      resizingHandle = hitH;
      canvas.setPointerCapture(e.pointerId);
      return;
    }
  }

  const hitPin = findHitPin(pt);
  if (hitPin && (currentTool === "pin" || currentTool === "select")) {
    pushHistory();
    draggingPinId = hitPin.id;
    dragLastPt = pt;
    selectedCommentId = hitPin.id;
    selectedAnnotationIndex = null;
    canvas.setPointerCapture(e.pointerId);
    renderCanvas();
    renderCommentsList();
    focusCommentTextarea(hitPin.id);
    return;
  }

  if (currentTool === "select") {
    const hitIdx = findHitAnnotation(pt);
    selectedCommentId = null;
    selectedAnnotationIndex = hitIdx;
    if (hitIdx !== null) {
      pushHistory();
      draggingAnnotation = hitIdx;
      dragLastPt = pt;
      canvas.setPointerCapture(e.pointerId);
    }
    renderCanvas();
    renderCommentsList();
    return;
  }

  if (currentTool === "pin") {
    pushHistory();
    const id = `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    comments.push({ id, x: pt.x, y: pt.y, color: currentColor, text: "" });
    selectedCommentId = id;
    selectedAnnotationIndex = null;
    updateButtons();
    renderCanvas();
    renderCommentsList();
    focusCommentTextarea(id);
    scheduleSave(true);
    return;
  }

  if (currentTool === "text") {
    e.preventDefault();
    pendingTextPos = pt;
    textPopover.style.left = `${Math.max(8, Math.min(window.innerWidth - 290, e.clientX))}px`;
    textPopover.style.top = `${Math.max(8, Math.min(window.innerHeight - 60, e.clientY))}px`;
    textPopover.style.display = "flex";
    textInput.value = "";
    requestAnimationFrame(() => {
      textInput.focus();
      setTimeout(() => textInput.focus(), 20);
    });
    return;
  }

  isDrawing = true;
  selectedCommentId = null;
  selectedAnnotationIndex = null;
  canvas.setPointerCapture(e.pointerId);
  if (currentTool === "pen" || currentTool === "highlight") {
    activeStroke = { type: currentTool, color: currentColor, size: currentSize, points: [pt] };
  } else {
    activeStroke = {
      type: currentTool,
      color: currentColor,
      size: currentSize,
      x1: pt.x,
      y1: pt.y,
      x2: pt.x,
      y2: pt.y,
    };
  }
  renderCanvas();
});

canvas.addEventListener("pointermove", (e) => {
  const pt = getCanvasPoint(e);
  if (currentTool === "crop" && isDrawing && cropRect) {
    cropRect.x2 = pt.x;
    cropRect.y2 = pt.y;
    const w = Math.round(Math.abs(cropRect.x2 - cropRect.x1));
    const h = Math.round(Math.abs(cropRect.y2 - cropRect.y1));
    cropDims.textContent = `${w} × ${h}px`;
    btnCropApply.disabled = w < 10 || h < 10;
    renderCanvas();
    return;
  }
  if (resizingHandle) {
    const item = comments.find((c) => c.id === resizingHandle.id);
    if (item) {
      applyHandleDrag(item, resizingHandle.handle, pt);
      renderCanvas();
    }
    return;
  }
  if (draggingPinId) {
    const pin = comments.find((c) => c.id === draggingPinId);
    if (pin && dragLastPt) {
      moveCommentItem(pin, pt.x - dragLastPt.x, pt.y - dragLastPt.y);
      dragLastPt = pt;
      renderCanvas();
    }
    return;
  }
  if (draggingAnnotation !== null && dragLastPt) {
    moveAnnotation(annotations[draggingAnnotation], pt.x - dragLastPt.x, pt.y - dragLastPt.y);
    dragLastPt = pt;
    renderCanvas();
    return;
  }
  if (!isDrawing || !activeStroke) return;
  if (activeStroke.type === "pen" || activeStroke.type === "highlight") {
    activeStroke.points.push(pt);
  } else {
    activeStroke.x2 = pt.x;
    activeStroke.y2 = pt.y;
  }
  renderCanvas();
});

canvas.addEventListener("pointerup", () => {
  if (resizingHandle) {
    const id = resizingHandle.id;
    resizingHandle = null;
    renderCommentsList();
    focusCommentTextarea(id);
    scheduleSave(true);
    return;
  }
  if (currentTool === "crop" && isDrawing) {
    isDrawing = false;
    return;
  }
  if (resizingHandle) {
    const item = comments.find((c) => c.id === resizingHandle.id);
    if (item) {
      applyHandleDrag(item, resizingHandle.handle, pt);
      renderCanvas();
    }
    return;
  }
  if (draggingPinId) {
    const id = draggingPinId;
    draggingPinId = null;
    dragLastPt = null;
    renderCommentsList();
    focusCommentTextarea(id);
    scheduleSave(true);
    return;
  }
  if (draggingAnnotation !== null) {
    draggingAnnotation = null;
    dragLastPt = null;
    scheduleSave(true);
    return;
  }
  if (!isDrawing || !activeStroke) return;
  isDrawing = false;
  const stroke = activeStroke;
  activeStroke = null;

  if (stroke.type === "rect" || stroke.type === "arrow") {
    if (Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1) >= 8) {
      pushHistory();
      const id = `${stroke.type}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      comments.push({
        id,
        kind: stroke.type,
        x1: stroke.x1,
        y1: stroke.y1,
        x2: stroke.x2,
        y2: stroke.y2,
        color: stroke.color,
        size: stroke.size,
        text: "",
      });
      selectedCommentId = id;
      selectedAnnotationIndex = null;
      updateButtons();
      renderCanvas();
      renderCommentsList();
      focusCommentTextarea(id);
      scheduleSave(true);
      return;
    }
    renderCanvas();
    return;
  }

  pushHistory();
  annotations.push(stroke);
  updateButtons();
  renderCanvas();
  scheduleSave(true);
});

// Crop apply/cancel
btnCropApply.addEventListener("click", async () => {
  if (!cropRect || !sourceImage) return;
  const x = Math.round(Math.min(cropRect.x1, cropRect.x2));
  const y = Math.round(Math.min(cropRect.y1, cropRect.y2));
  const w = Math.round(Math.abs(cropRect.x2 - cropRect.x1));
  const h = Math.round(Math.abs(cropRect.y2 - cropRect.y1));
  if (w < 10 || h < 10) return;

  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  off.getContext("2d").drawImage(sourceImage, x, y, w, h, 0, 0, w, h);
  const croppedUrl = off.toDataURL("image/png");

  // Shift existing annotations & comments to new origin
  annotations.forEach((item) => moveAnnotation(item, -x, -y));
  comments.forEach((p) => moveCommentItem(p, -x, -y));

  cropRect = null;
  selectTool("pin");
  await loadImageFromDataUrl(croppedUrl, false);
  scheduleSave(true);
  setStatus(`Cropped to ${w}×${h}px`);
});

btnCropCancel.addEventListener("click", () => selectTool("pin"));

// Text popover
function commitText() {
  const val = textInput.value.trim();
  if (val && pendingTextPos) {
    pushHistory();
    annotations.push({
      type: "text",
      color: currentColor,
      size: currentSize,
      x: pendingTextPos.x,
      y: pendingTextPos.y,
      text: val,
    });
    updateButtons();
    renderCanvas();
    scheduleSave(true);
  }
  pendingTextPos = null;
  textPopover.style.display = "none";
}

textOk.addEventListener("click", commitText);
textCancel.addEventListener("click", () => {
  pendingTextPos = null;
  textPopover.style.display = "none";
});
textInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") commitText();
  if (e.key === "Escape") {
    pendingTextPos = null;
    textPopover.style.display = "none";
  }
});

// Toolbar bindings
document.getElementById("tool-buttons").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-tool]");
  if (btn) selectTool(btn.dataset.tool);
});

document.getElementById("color-swatches").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-color]");
  if (!btn) return;
  currentColor = btn.dataset.color;
  customColorInput.value = currentColor;
  document
    .querySelectorAll("#color-swatches button")
    .forEach((b) => b.classList.toggle("active", b === btn));
});

customColorInput.addEventListener("input", (e) => {
  currentColor = e.target.value;
  document.querySelectorAll("#color-swatches button").forEach((b) => b.classList.remove("active"));
});

document.getElementById("size-buttons").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-size]");
  if (!btn) return;
  currentSize = Number(btn.dataset.size);
  document
    .querySelectorAll("#size-buttons button")
    .forEach((b) => b.classList.toggle("active", b === btn));
});

btnZoomIn.addEventListener("click", () => {
  if (!sourceImage) return;
  const r = stage.getBoundingClientRect();
  zoomAtPoint(getCurrentScale() * 1.25, r.left + r.width / 2, r.top + r.height / 2);
});

btnZoomOut.addEventListener("click", () => {
  if (!sourceImage) return;
  const r = stage.getBoundingClientRect();
  zoomAtPoint(getCurrentScale() / 1.25, r.left + r.width / 2, r.top + r.height / 2);
});

btnZoomFit.addEventListener("click", () => {
  zoomMode = "fit";
  applyCanvasDisplaySize();
});

// Photoshop-style wheel zoom & Space/Middle-click pan
stage.addEventListener(
  "wheel",
  (e) => {
    if (!sourceImage) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAtPoint(getCurrentScale() * factor, e.clientX, e.clientY);
  },
  { passive: false }
);

stage.addEventListener("pointerdown", (e) => {
  if (!sourceImage) return;
  if (spacePressed || e.button === 1) {
    e.preventDefault();
    isStagePanning = true;
    panStartClient = { x: e.clientX, y: e.clientY };
    panStartOffset = { x: panX, y: panY };
    stage.classList.add("dragging");
    stage.setPointerCapture(e.pointerId);
  }
});

stage.addEventListener("pointermove", (e) => {
  if (!isStagePanning || !panStartClient || !panStartOffset) return;
  panX = panStartOffset.x + (e.clientX - panStartClient.x);
  panY = panStartOffset.y + (e.clientY - panStartClient.y);
  canvasWrap.style.transform = `translate(${panX}px, ${panY}px)`;
});

stage.addEventListener("pointerup", (e) => {
  if (!isStagePanning) return;
  isStagePanning = false;
  panStartClient = null;
  panStartOffset = null;
  stage.classList.remove("dragging");
  try {
    stage.releasePointerCapture(e.pointerId);
  } catch {
    // ignore
  }
});

btnUndo.addEventListener("click", () => {
  if (!undoStack.length) return;
  redoStack.push(cloneState());
  restoreState(undoStack.pop());
});

btnRedo.addEventListener("click", () => {
  if (!redoStack.length) return;
  undoStack.push(cloneState());
  restoreState(redoStack.pop());
});

btnClear.addEventListener("click", () => {
  if (!annotations.length && !comments.length) return;
  pushHistory();
  annotations = [];
  comments = [];
  selectedCommentId = null;
  selectedAnnotationIndex = null;
  updateButtons();
  renderCanvas();
  renderCommentsList();
  scheduleSave(true);
});

btnLoad.addEventListener("click", () => fileInput.click());
btnChoose.addEventListener("click", () => fileInput.click());
btnPaste.addEventListener("click", async () => {
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith("image/"));
      if (imgType) {
        const blob = await item.getType(imgType);
        const file = new File([blob], "pasted-image.png", { type: imgType });
        handleFile(file);
        return;
      }
    }
    setStatus("No image found in clipboard");
  } catch {
    setStatus("Press Ctrl+V to paste an image from clipboard");
  }
});
fileInput.addEventListener("change", (e) => {
  if (e.target.files?.[0]) handleFile(e.target.files[0]);
  fileInput.value = "";
});

// Keyboard shortcuts (ignored when typing in inputs/textareas)
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    aboutBackdrop.style.display = "none";
    settingsPopover.style.display = "none";
    if (textPopover.style.display === "flex") {
      pendingTextPos = null;
      textPopover.style.display = "none";
      return;
    }
    if (currentTool === "crop") {
      selectTool("pin");
      return;
    }
    if (selectedCommentId || selectedAnnotationIndex !== null) {
      selectedCommentId = null;
      selectedAnnotationIndex = null;
      renderCanvas();
      renderCommentsList();
      return;
    }
  }

  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;

  if (e.code === "Space" && sourceImage) {
    e.preventDefault();
    if (!spacePressed) {
      spacePressed = true;
      stage.classList.add("panning");
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && sourceImage) {
    const sel = window.getSelection()?.toString();
    if (!sel) {
      e.preventDefault();
      btnCopy.click();
      return;
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && sourceImage) {
    e.preventDefault();
    btnDownload.click();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
    e.preventDefault();
    btnLoad.click();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    if (!btnAttach.disabled) {
      e.preventDefault();
      btnAttach.click();
    }
    return;
  }
  if (e.key === "[" || e.key === "]") {
    e.preventDefault();
    const sizes = [3, 6, 11];
    const idx = sizes.indexOf(currentSize);
    const nextIdx = e.key === "]" ? Math.min(sizes.length - 1, idx + 1) : Math.max(0, idx - 1);
    currentSize = sizes[nextIdx];
    document
      .querySelectorAll("#size-buttons button")
      .forEach((b) => b.classList.toggle("active", Number(b.dataset.size) === currentSize));
    return;
  }
  if (e.key === "=" || e.key === "+") {
    e.preventDefault();
    btnZoomIn.click();
    return;
  }
  if (e.key === "-") {
    e.preventDefault();
    btnZoomOut.click();
    return;
  }
  if (e.key === "0") {
    e.preventDefault();
    btnZoomFit.click();
    return;
  }
  if (e.key === "1" && sourceImage) {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    zoomAtPoint(1, r.left + r.width / 2, r.top + r.height / 2);
    return;
  }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) btnRedo.click();
    else btnUndo.click();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
    e.preventDefault();
    btnRedo.click();
    return;
  }
  if ((e.key === "Delete" || e.key === "Backspace") && sourceImage) {
    if (selectedAnnotationIndex !== null) {
      e.preventDefault();
      pushHistory();
      annotations.splice(selectedAnnotationIndex, 1);
      selectedAnnotationIndex = null;
      updateButtons();
      renderCanvas();
      scheduleSave(true);
    } else if (selectedCommentId) {
      e.preventDefault();
      pushHistory();
      comments = comments.filter((c) => c.id !== selectedCommentId);
      selectedCommentId = null;
      updateButtons();
      renderCanvas();
      renderCommentsList();
      scheduleSave(true);
    }
    return;
  }

  const keyMap = {
    v: "select",
    p: "pin",
    a: "arrow",
    r: "rect",
    u: "rect",
    o: "circle",
    d: "pen",
    h: "highlight",
    b: "blur",
    m: "loupe",
    i: "eyedropper",
    t: "text",
    c: "crop",
  };
  const mapped = keyMap[e.key.toLowerCase()];
  if (mapped) selectTool(mapped);
});

window.addEventListener("keyup", (e) => {
  if (e.code === "Space") {
    spacePressed = false;
    stage.classList.remove("panning");
  }
});

// Drag & drop + Paste
stage.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});
stage.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
stage.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) handleFile(file);
});

window.addEventListener("paste", async (e) => {
  const items = e.clipboardData?.items || [];
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        if (optNewTabPaste.checked && sourceDataUrl) {
          syncActiveTabToArray();
          const newTab = createEmptyTab();
          tabs.push(newTab);
          await switchToTab(newTab.id);
        }
        handleFile(file);
        break;
      }
    }
  }
});

function updateSettingsIndicator() {
  const activeBtn = settingsPopover.querySelector(".settings-tab.active");
  if (!activeBtn) return;
  settingsTabIndicator.style.width = `${activeBtn.offsetWidth}px`;
  settingsTabIndicator.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
}

// Settings popover
btnSettings.addEventListener("click", (e) => {
  e.stopPropagation();
  const isOpen = settingsPopover.style.display === "flex";
  settingsPopover.style.display = isOpen ? "none" : "flex";
  if (!isOpen) {
    requestAnimationFrame(updateSettingsIndicator);
  }
});

settingsPopover.addEventListener("click", (e) => e.stopPropagation());
window.addEventListener("click", () => {
  settingsPopover.style.display = "none";
});

settingsBody.addEventListener("transitionend", (e) => {
  if (e.propertyName === "height") {
    settingsBody.style.height = "";
  }
});

settingsPopover.querySelectorAll(".settings-tab").forEach((tabBtn) => {
  tabBtn.addEventListener("click", () => {
    if (tabBtn.classList.contains("active")) return;
    const target = tabBtn.dataset.settingsTab;
    const startH = settingsBody.offsetHeight;
    settingsBody.style.height = `${startH}px`;

    settingsPopover.querySelectorAll(".settings-tab").forEach((b) => {
      b.classList.toggle("active", b === tabBtn);
    });
    settingsPopover.querySelectorAll(".settings-pane").forEach((p) => {
      p.classList.toggle("active", p.dataset.settingsPane === target);
    });
    updateSettingsIndicator();

    settingsBody.style.height = "auto";
    const endH = settingsBody.offsetHeight;
    settingsBody.style.height = `${startH}px`;
    void settingsBody.offsetHeight;
    settingsBody.style.height = `${endH}px`;
  });
});

optNewTabPaste.addEventListener("change", saveSettingsToServer);
optClearAfterAttach.addEventListener("change", saveSettingsToServer);

optDisableCheckerboard.addEventListener("change", () => {
  stage.classList.toggle("no-checkerboard", optDisableCheckerboard.checked);
  saveSettingsToServer();
});

optDisableAdb.addEventListener("change", () => {
  saveSettingsToServer();
  if (optDisableAdb.checked) {
    adbBar.style.display = "none";
    activeDevice = null;
    lastKnownConnectedSerial = null;
    stopLiveMode();
    updateAdbButtons();
  } else {
    pollAdbOnce();
  }
});

// Split-slider Diff Compare
let diffSplitPct = 50;
let isDraggingDiff = false;

function setDiffSplit(pct) {
  diffSplitPct = Math.max(2, Math.min(98, pct));
  diffTop.style.clipPath = `inset(0 ${100 - diffSplitPct}% 0 0)`;
  diffDivider.style.left = `${diffSplitPct}%`;
}

function openDiffMode() {
  syncActiveTabToArray();
  const loaded = tabs.filter((t) => Boolean(t.sourceDataUrl));
  if (loaded.length < 2) return;
  const curTab = loaded.find((t) => t.id === activeTabId) || loaded[0];
  const others = loaded.filter((t) => t.id !== curTab.id);

  diffSelect.innerHTML = "";
  others.forEach((t, i) => {
    const opt = document.createElement("option");
    opt.value = t.id;
    opt.textContent = t.fileName || `Image ${i + 1}`;
    diffSelect.appendChild(opt);
  });

  const target = others[0];
  isDiffMode = true;
  stopLiveMode();
  dropzone.style.display = "none";
  canvasWrap.style.display = "none";
  diffBar.style.display = "flex";
  diffWrap.style.display = "block";
  diffImgBase.src = curTab.sourceDataUrl;
  diffImgOver.src = target.sourceDataUrl;
  setDiffSplit(50);
  btnCompare.classList.add("active");
}

function closeDiffMode() {
  if (!isDiffMode) return;
  isDiffMode = false;
  diffBar.style.display = "none";
  diffWrap.style.display = "none";
  btnCompare.classList.remove("active");
  if (sourceImage) canvasWrap.style.display = "flex";
  else dropzone.style.display = "block";
}

btnCompare.addEventListener("click", () => {
  if (isDiffMode) closeDiffMode();
  else openDiffMode();
});

btnDiffClose.addEventListener("click", closeDiffMode);
diffSelect.addEventListener("change", () => {
  const target = tabs.find((t) => t.id === diffSelect.value);
  if (target?.sourceDataUrl) diffImgOver.src = target.sourceDataUrl;
});

diffDivider.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  isDraggingDiff = true;
  diffDivider.setPointerCapture(e.pointerId);
});
diffDivider.addEventListener("pointermove", (e) => {
  if (!isDraggingDiff) return;
  const r = diffWrap.getBoundingClientRect();
  setDiffSplit(((e.clientX - r.left) / r.width) * 100);
});
diffDivider.addEventListener("pointerup", () => {
  isDraggingDiff = false;
});

// About dialog
btnAbout.addEventListener("click", () => {
  aboutBackdrop.style.display = "flex";
});
btnAboutClose.addEventListener("click", () => {
  aboutBackdrop.style.display = "none";
});
aboutBackdrop.addEventListener("click", (e) => {
  if (e.target === aboutBackdrop) aboutBackdrop.style.display = "none";
});
aboutRepoLink.addEventListener("click", async (e) => {
  const caps = app.getHostCapabilities() || {};
  if (caps.openLinks) {
    e.preventDefault();
    try {
      await app.openLink({ url: aboutRepoLink.href });
    } catch {
      // fallback
    }
  }
});

// Export / Copy / Attach / Send
let copyResetTimer = null;
btnCopy.addEventListener("click", async () => {
  if (!sourceImage) return;
  try {
    const dataUrl = renderExportPng();
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    btnCopy.textContent = "Copied!";
  } catch {
    btnCopy.textContent = "Copy failed";
  }
  if (copyResetTimer) clearTimeout(copyResetTimer);
  copyResetTimer = setTimeout(() => {
    btnCopy.textContent = "Copy PNG";
  }, 1800);
});

btnDownload.addEventListener("click", () => {
  if (!sourceImage) return;
  const dataUrl = renderExportPng();
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = fileName.replace(/\.\w+$/, "") + "-annotated.png";
  a.click();
  setStatus("Downloaded annotated PNG");
});

btnAttach.addEventListener("click", async () => {
  syncActiveTabToArray();
  const loadedTabs = tabs.filter((t) => Boolean(t.sourceDataUrl));
  if (loadedTabs.length === 0) return;

  btnAttach.disabled = true;
  setStatus(`Saving & attaching ${loadedTabs.length} image(s) to next message...`);
  try {
    const resourceLinks = [];
    for (let i = 0; i < loadedTabs.length; i++) {
      const tab = loadedTabs[i];
      const saved = await persistSession(true, tab);
      if (saved?.resourceUri) {
        const cCount = (tab.comments || []).length;
        resourceLinks.push({
          type: "resource_link",
          uri: saved.resourceUri,
          name: tab.fileName || `annotated-${i + 1}.png`,
          title: `${tab.fileName || `Image ${i + 1}`} (${cCount} comment${cCount === 1 ? "" : "s"})`,
          mimeType: "image/png",
        });
      }
    }

    const totalComments = loadedTabs.reduce((acc, t) => acc + (t.comments?.length || 0), 0);
    const summary = formatAllTabsSummary(loadedTabs);
    const label =
      loadedTabs.length > 1
        ? `Image Annotations (${loadedTabs.length} images, ${totalComments} comments)`
        : `Image Annotations (${totalComments} comment${totalComments === 1 ? "" : "s"})`;

    const content = [
      {
        type: "text",
        text: summary,
        _meta: { "com.google.antigravity/ui": { label } },
      },
      ...resourceLinks,
    ];
    await app.updateModelContext({ content });
    setStatus(`Attached ${loadedTabs.length} annotated image${loadedTabs.length === 1 ? "" : "s"} to your next message!`);
    if (optClearAfterAttach.checked) {
      const fresh = createEmptyTab();
      tabs = [fresh];
      activeTabId = null;
      await switchToTab(fresh.id);
      scheduleSave(false);
    }
  } catch (err) {
    setStatus(`Attach failed: ${err?.message || err}`);
  } finally {
    updateButtons();
  }
});

btnSend.addEventListener("click", async () => {
  syncActiveTabToArray();
  const loadedTabs = tabs.filter((t) => Boolean(t.sourceDataUrl));
  if (loadedTabs.length === 0) return;

  btnSend.disabled = true;
  setStatus(`Sending ${loadedTabs.length} image(s) to chat...`);
  try {
    const savedPaths = [];
    for (const tab of loadedTabs) {
      const saved = await persistSession(true, tab);
      if (saved?.savedPath) savedPaths.push(saved.savedPath);
    }
    const summary = formatAllTabsSummary(loadedTabs);
    const pathNote = savedPaths.length ? `\n\nSaved PNGs:\n${savedPaths.join("\n")}` : "";
    await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: summary + pathNote }],
    });
    setStatus(`Sent ${loadedTabs.length} image${loadedTabs.length === 1 ? "" : "s"} to chat!`);
  } catch (err) {
    setStatus(`Send failed: ${err?.message || err}`);
  } finally {
    updateButtons();
  }
});

// ADB integration
async function pollAdbOnce() {
  if (optDisableAdb.checked) return;
  try {
    const res = await app.callServerTool({ name: "adb_status", arguments: {} });
    const data = res?.structuredContent;
    if (!data?.available) {
      adbBar.style.display = "none";
      activeDevice = null;
      lastKnownConnectedSerial = null;
      stopLiveMode();
      updateAdbButtons();
      return;
    }

    const devices = data.devices || [];
    const readyDevices = devices.filter((d) => d.state === "device");
    const unauth = devices.find((d) => d.state === "unauthorized");

    if (readyDevices.length > 0) {
      adbBar.style.display = "flex";
      const chosen =
        readyDevices.find((d) => d.serial === selectedAdbSerial) || readyDevices[0];
      selectedAdbSerial = chosen.serial;
      activeDevice = chosen;
      adbDot.className = "adb-dot connected";

      if (readyDevices.length > 1) {
        adbDeviceSelect.style.display = "inline-block";
        adbStatusText.style.display = "none";
        const curKey = readyDevices.map((d) => d.serial).join(",");
        if (adbDeviceSelect.dataset.keys !== curKey) {
          adbDeviceSelect.dataset.keys = curKey;
          adbDeviceSelect.innerHTML = "";
          readyDevices.forEach((d) => {
            const opt = document.createElement("option");
            opt.value = d.serial;
            opt.textContent = `${d.model} (${d.serial})`;
            adbDeviceSelect.appendChild(opt);
          });
        }
        adbDeviceSelect.value = chosen.serial;
      } else {
        adbDeviceSelect.style.display = "none";
        adbStatusText.style.display = "inline";
        adbStatusText.textContent = `${chosen.model} (${chosen.serial})`;
      }

      // Auto-trigger live preview on newly connected phone if no image is loaded
      if (lastKnownConnectedSerial !== chosen.serial) {
        lastKnownConnectedSerial = chosen.serial;
        if (!sourceImage && !isLiveMode) {
          startLiveMode();
        }
      }
    } else if (unauth) {
      adbBar.style.display = "flex";
      adbDeviceSelect.style.display = "none";
      adbStatusText.style.display = "inline";
      activeDevice = null;
      lastKnownConnectedSerial = null;
      adbDot.className = "adb-dot warn";
      adbStatusText.textContent = `Phone unauthorized — accept USB debugging prompt`;
      stopLiveMode();
    } else {
      adbBar.style.display = "none";
      adbDeviceSelect.style.display = "none";
      activeDevice = null;
      lastKnownConnectedSerial = null;
      stopLiveMode();
    }
    updateAdbButtons();
  } catch {
    // Ignore transient poll errors
  }
}

function updateAdbButtons() {
  const ready = Boolean(activeDevice);
  btnAdbLive.disabled = !ready;
  btnAdbSnap.disabled = !ready;
  btnAdbLive.classList.toggle("active", isLiveMode);
  btnAdbLive.textContent = isLiveMode ? "Stop Live" : "Live Screen";
}

let isAdbPolling = false;
function startAdbPolling() {
  if (isAdbPolling) return;
  isAdbPolling = true;
  const loop = async () => {
    await pollAdbOnce();
    setTimeout(loop, 4000);
  };
  loop();
}

async function launchScrcpy(dev = activeDevice) {
  if (!dev) return;
  try {
    await app.callServerTool({
      name: "adb_launch_scrcpy",
      arguments: { serial: dev.serial, model: dev.model },
    });
    btnAdbScrcpy.textContent = "scrcpy Running";
    setStatus(`Launched scrcpy for ${dev.model}`);
  } catch (err) {
    setStatus(`scrcpy error: ${err?.message || err}`);
  }
}

async function fetchAdbFrame() {
  if (!activeDevice) return null;
  const res = await app.callServerTool({
    name: "adb_screenshot",
    arguments: { serial: activeDevice.serial },
  });
  return res?.structuredContent?.dataUrl || null;
}

async function liveLoopStep() {
  if (!isLiveMode || !activeDevice) return;
  try {
    const url = await fetchAdbFrame();
    if (url && isLiveMode) {
      latestLiveDataUrl = url;
      liveImg.src = url;
    }
  } catch {
    // keep trying while live
  }
  if (isLiveMode) {
    liveLoopTimer = setTimeout(liveLoopStep, 350);
  }
}

function startLiveMode() {
  if (!activeDevice || isLiveMode) return;
  isLiveMode = true;
  dropzone.style.display = "none";
  canvasWrap.style.display = "none";
  livePreviewWrap.style.display = "flex";
  updateAdbButtons();
  setStatus(`Streaming live screen from ${activeDevice.model}...`);
  liveLoopStep();
}

function stopLiveMode() {
  if (!isLiveMode) return;
  isLiveMode = false;
  if (liveLoopTimer) {
    clearTimeout(liveLoopTimer);
    liveLoopTimer = null;
  }
  livePreviewWrap.style.display = "none";
  if (sourceImage) {
    canvasWrap.style.display = "flex";
  } else {
    dropzone.style.display = "block";
  }
  updateAdbButtons();
}

btnAdbLive.addEventListener("click", () => {
  if (isLiveMode) stopLiveMode();
  else startLiveMode();
});

btnAdbSnap.addEventListener("click", async () => {
  if (!activeDevice) return;
  btnAdbSnap.disabled = true;
  setStatus(`Capturing snapshot from ${activeDevice.model}...`);
  try {
    const url = latestLiveDataUrl && isLiveMode ? latestLiveDataUrl : await fetchAdbFrame();
    if (!url) throw new Error("Empty screenshot");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    fileName = `${activeDevice.model.replace(/\s+/g, "_")}-${stamp}.png`;
    await loadImageFromDataUrl(url, true);
    setStatus(`Snapshot captured (${sourceImage.naturalWidth}×${sourceImage.naturalHeight})`);
  } catch (err) {
    setStatus(`Snapshot failed: ${err?.message || err}`);
  } finally {
    updateAdbButtons();
  }
});

adbDeviceSelect.addEventListener("change", () => {
  selectedAdbSerial = adbDeviceSelect.value;
  pollAdbOnce();
});

// Tap & swipe in Live Screen preview
let livePointerStart = null;
liveImg.addEventListener("pointerdown", (e) => {
  if (!isLiveMode || !activeDevice || !liveImg.naturalWidth) return;
  e.preventDefault();
  livePointerStart = { x: e.clientX, y: e.clientY };
});

liveImg.addEventListener("pointerup", async (e) => {
  if (!livePointerStart || !isLiveMode || !activeDevice || !liveImg.naturalWidth) return;
  const r = liveImg.getBoundingClientRect();
  const toDevice = (cx, cy) => ({
    x: Math.max(0, Math.min(liveImg.naturalWidth, ((cx - r.left) / r.width) * liveImg.naturalWidth)),
    y: Math.max(0, Math.min(liveImg.naturalHeight, ((cy - r.top) / r.height) * liveImg.naturalHeight)),
  });
  const p1 = toDevice(livePointerStart.x, livePointerStart.y);
  const p2 = toDevice(e.clientX, e.clientY);
  const dist = Math.hypot(e.clientX - livePointerStart.x, e.clientY - livePointerStart.y);
  livePointerStart = null;

  try {
    await app.callServerTool({
      name: "adb_input",
      arguments:
        dist < 10
          ? { serial: activeDevice.serial, action: "tap", x1: p1.x, y1: p1.y }
          : { serial: activeDevice.serial, action: "swipe", x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y },
    });
  } catch {
    // ignore input errors
  }
});

init();
