import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "Image Annotator", version: "1.0.0" }, {});

// State
let sourceImage = null;
let sourceDataUrl = null;
let fileName = "annotated-image.png";
let annotations = [];
let comments = [];
let undoStack = [];
let redoStack = [];
let currentTool = "pin";
let currentColor = "#ef4444";
let currentSize = 6;
let selectedCommentId = null;
let selectedAnnotationIndex = null;
let zoomMode = "fit"; // "fit" or numeric scale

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
const adbDot = document.getElementById("adb-dot");
const adbStatusText = document.getElementById("adb-status-text");
const chkAutoScrcpy = document.getElementById("chk-auto-scrcpy");
const btnAdbLive = document.getElementById("btn-adb-live");
const btnAdbSnap = document.getElementById("btn-adb-snap");
const btnAdbScrcpy = document.getElementById("btn-adb-scrcpy");
const livePreviewWrap = document.getElementById("live-preview-wrap");
const liveImg = document.getElementById("live-img");

// ADB state
let activeDevice = null;
let lastKnownConnectedSerial = null;
let isLiveMode = false;
let liveLoopTimer = null;
let latestLiveDataUrl = null;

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

async function loadSessionFromServer() {
  try {
    const res = await app.callServerTool({ name: "get_session", arguments: {} });
    const data = res?.structuredContent;
    if (data?.sourceDataUrl) {
      annotations = Array.isArray(data.annotations) ? data.annotations : [];
      comments = Array.isArray(data.comments) ? data.comments : [];
      fileName = data.fileName || "annotated-image.png";
      undoStack = [];
      redoStack = [];
      await loadImageFromDataUrl(data.sourceDataUrl, false);
      setStatus(`Loaded ${fileName} (${sourceImage.naturalWidth}×${sourceImage.naturalHeight})`);
    } else {
      setStatus("Ready — paste or drop an image");
    }
  } catch {
    setStatus("Ready — paste or drop an image");
  }
}

function scheduleSave(includePng = false) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persistSession(includePng), 250);
}

async function persistSession(includePng = false) {
  if (!sourceDataUrl) return null;
  try {
    const payload = { sourceDataUrl, fileName, annotations, comments };
    if (includePng && sourceImage) {
      payload.annotatedPngBase64 = renderExportPng();
    }
    const res = await app.callServerTool({ name: "save_session", arguments: payload });
    return res?.structuredContent || null;
  } catch {
    return null;
  }
}

function applyCanvasDisplaySize() {
  if (!sourceImage) return;
  if (zoomMode === "fit") {
    const pad = 24;
    const availW = Math.max(120, stage.clientWidth - pad);
    const availH = Math.max(120, stage.clientHeight - pad);
    const scale = Math.min(availW / canvas.width, availH / canvas.height, 1);
    canvas.style.width = `${Math.round(canvas.width * scale)}px`;
    canvas.style.height = `${Math.round(canvas.height * scale)}px`;
    btnZoomFit.textContent = "Fit";
  } else {
    canvas.style.width = `${Math.round(canvas.width * zoomMode)}px`;
    canvas.style.height = `${Math.round(canvas.height * zoomMode)}px`;
    btnZoomFit.textContent = `${Math.round(zoomMode * 100)}%`;
  }
}

window.addEventListener("resize", applyCanvasDisplaySize);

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
  const hasImg = Boolean(sourceImage);
  btnCopy.disabled = !hasImg;
  btnDownload.disabled = !hasImg;
  btnAttach.disabled = !hasImg;
  btnSend.disabled = !hasImg;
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

function drawPin(targetCtx, pin, index, isSelected, scaleFactor = 1) {
  const r = 15 * scaleFactor;
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.arc(pin.x, pin.y, r, 0, Math.PI * 2);
  targetCtx.fillStyle = isSelected ? "#3b82f6" : (pin.color || "#ef4444");
  targetCtx.fill();
  targetCtx.lineWidth = 3 * scaleFactor;
  targetCtx.strokeStyle = "#ffffff";
  targetCtx.stroke();

  targetCtx.fillStyle = "#ffffff";
  targetCtx.font = `700 ${13 * scaleFactor}px system-ui, sans-serif`;
  targetCtx.textAlign = "center";
  targetCtx.textBaseline = "middle";
  targetCtx.fillText(String(index + 1), pin.x, pin.y + 0.5 * scaleFactor);
  targetCtx.restore();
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

function findHitPin(pt) {
  const scaleFactor = Math.max(1, Math.min(canvas.width, canvas.height) / 720);
  const hitR = 20 * scaleFactor;
  for (let i = comments.length - 1; i >= 0; i--) {
    const p = comments[i];
    const dx = pt.x - p.x;
    const dy = pt.y - p.y;
    if (dx * dx + dy * dy <= hitR * hitR) return p;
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
  if (comments.length === 0) {
    commentsList.innerHTML =
      '<div class="comment-empty">Select the <strong>Pin</strong> tool and click anywhere on the image to add a positional comment.</div>';
    return;
  }

  commentsList.innerHTML = "";
  comments.forEach((pin, idx) => {
    const xPct = ((pin.x / canvas.width) * 100).toFixed(1);
    const yPct = ((pin.y / canvas.height) * 100).toFixed(1);

    const card = document.createElement("div");
    card.className = `comment-card${pin.id === selectedCommentId ? " selected" : ""}`;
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

    const coords = document.createElement("span");
    coords.className = "coords";
    coords.textContent = `(${xPct}%, ${yPct}%)`;

    left.appendChild(badge);
    left.appendChild(coords);

    const delBtn = document.createElement("button");
    delBtn.className = "ghost";
    delBtn.textContent = "×";
    delBtn.style.padding = "2px 6px";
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
    ta.placeholder = "Describe what to change here...";
    ta.value = pin.text || "";
    ta.dataset.pinId = pin.id;
    ta.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (selectedCommentId !== pin.id) {
        selectedCommentId = pin.id;
        renderCanvas();
      }
    });
    ta.addEventListener("input", (ev) => {
      pin.text = ev.target.value;
      scheduleSave(false);
    });

    card.appendChild(head);
    card.appendChild(ta);
    commentsList.appendChild(card);
  });
}

function formatCommentsSummary() {
  const lines = [`Annotated image: ${fileName} (${canvas.width}×${canvas.height}px)`];
  if (comments.length > 0) {
    lines.push("", "Positional comments:");
    comments.forEach((pin, idx) => {
      const xPct = ((pin.x / canvas.width) * 100).toFixed(1);
      const yPct = ((pin.y / canvas.height) * 100).toFixed(1);
      const px = Math.round(pin.x);
      const py = Math.round(pin.y);
      const body = (pin.text || "").trim() || "(no comment text)";
      lines.push(`#${idx + 1} at (${xPct}%, ${yPct}%) [${px}px, ${py}px]: ${body}`);
    });
  } else {
    lines.push("Visual annotations added directly on the image.");
  }
  return lines.join("\n");
}

function selectTool(tool) {
  currentTool = tool;
  document
    .querySelectorAll("#tool-buttons button")
    .forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  cropBar.style.display = tool === "crop" && sourceImage ? "flex" : "none";
  if (tool !== "crop") {
    cropRect = null;
    btnCropApply.disabled = true;
    cropDims.textContent = "Drag to select crop area";
    renderCanvas();
  }
}

// Canvas pointer events
canvas.addEventListener("pointerdown", (e) => {
  if (!sourceImage) return;
  const pt = getCanvasPoint(e);

  if (currentTool === "crop") {
    isDrawing = true;
    cropRect = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
    canvas.setPointerCapture(e.pointerId);
    renderCanvas();
    return;
  }

  const hitPin = findHitPin(pt);
  if (hitPin && (currentTool === "pin" || currentTool === "select")) {
    pushHistory();
    draggingPinId = hitPin.id;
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
    textPopover.style.left = `${Math.min(window.innerWidth - 290, e.clientX)}px`;
    textPopover.style.top = `${Math.min(window.innerHeight - 60, e.clientY)}px`;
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
  if (draggingPinId) {
    const pin = comments.find((c) => c.id === draggingPinId);
    if (pin) {
      pin.x = pt.x;
      pin.y = pt.y;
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
  if (currentTool === "crop" && isDrawing) {
    isDrawing = false;
    return;
  }
  if (draggingPinId) {
    const id = draggingPinId;
    draggingPinId = null;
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
  pushHistory();
  annotations.push(activeStroke);
  activeStroke = null;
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

  // Shift existing annotations & pins to new origin
  annotations.forEach((item) => moveAnnotation(item, -x, -y));
  comments.forEach((p) => {
    p.x -= x;
    p.y -= y;
  });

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
  document
    .querySelectorAll("#color-swatches button")
    .forEach((b) => b.classList.toggle("active", b === btn));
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
  const cur = zoomMode === "fit" ? canvas.getBoundingClientRect().width / canvas.width : zoomMode;
  zoomMode = Math.min(3, cur * 1.25);
  applyCanvasDisplaySize();
});

btnZoomOut.addEventListener("click", () => {
  if (!sourceImage) return;
  const cur = zoomMode === "fit" ? canvas.getBoundingClientRect().width / canvas.width : zoomMode;
  zoomMode = Math.max(0.2, cur / 1.25);
  applyCanvasDisplaySize();
});

btnZoomFit.addEventListener("click", () => {
  zoomMode = "fit";
  applyCanvasDisplaySize();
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
fileInput.addEventListener("change", (e) => {
  if (e.target.files?.[0]) handleFile(e.target.files[0]);
  fileInput.value = "";
});

// Keyboard shortcuts (ignored when typing in inputs/textareas)
window.addEventListener("keydown", (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;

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
    o: "circle",
    d: "pen",
    h: "highlight",
    b: "blur",
    t: "text",
    c: "crop",
  };
  const mapped = keyMap[e.key.toLowerCase()];
  if (mapped) selectTool(mapped);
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

window.addEventListener("paste", (e) => {
  const items = e.clipboardData?.items || [];
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        handleFile(file);
        break;
      }
    }
  }
});

// Export / Copy / Attach / Send
btnCopy.addEventListener("click", async () => {
  if (!sourceImage) return;
  try {
    const dataUrl = renderExportPng();
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    setStatus("Copied annotated PNG to clipboard!");
  } catch (err) {
    setStatus(`Clipboard copy failed: ${err?.message || err}`);
  }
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
  if (!sourceImage) return;
  btnAttach.disabled = true;
  setStatus("Saving & attaching to next message...");
  try {
    const saved = await persistSession(true);
    const summary = formatCommentsSummary();
    const label = `Image Annotations (${comments.length} comment${comments.length === 1 ? "" : "s"})`;
    const content = [
      {
        type: "text",
        text: summary,
        _meta: { "com.google.antigravity/ui": { label } },
      },
    ];
    if (saved?.resourceUri) {
      content.push({
        type: "resource_link",
        uri: saved.resourceUri,
        name: "annotated-image.png",
        title: "Annotated Image",
        mimeType: "image/png",
      });
    }
    await app.updateModelContext({ content });
    setStatus("Attached to your next chat message!");
  } catch (err) {
    setStatus(`Attach failed: ${err?.message || err}`);
  } finally {
    btnAttach.disabled = false;
  }
});

btnSend.addEventListener("click", async () => {
  if (!sourceImage) return;
  btnSend.disabled = true;
  setStatus("Sending to chat...");
  try {
    const saved = await persistSession(true);
    const summary = formatCommentsSummary();
    const pathNote = saved?.savedPath ? `\n\nSaved PNG: ${saved.savedPath}` : "";
    await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: summary + pathNote }],
    });
    setStatus("Sent annotations to chat!");
  } catch (err) {
    setStatus(`Send failed: ${err?.message || err}`);
  } finally {
    btnSend.disabled = false;
  }
});

// ADB & scrcpy integration
async function pollAdbOnce() {
  try {
    const res = await app.callServerTool({ name: "adb_status", arguments: {} });
    const data = res?.structuredContent;
    if (!data?.available) {
      adbDot.className = "adb-dot warn";
      adbStatusText.textContent = "adb not found on PATH";
      activeDevice = null;
      updateAdbButtons();
      return;
    }

    const devices = data.devices || [];
    const ready = devices.find((d) => d.state === "device");
    const unauth = devices.find((d) => d.state === "unauthorized");

    if (ready) {
      activeDevice = ready;
      adbDot.className = "adb-dot connected";
      adbStatusText.textContent = `${ready.model} (${ready.serial})`;
      btnAdbScrcpy.textContent = ready.scrcpyRunning ? "scrcpy Running" : "Launch scrcpy";

      // Auto-trigger on newly connected phone
      if (lastKnownConnectedSerial !== ready.serial) {
        lastKnownConnectedSerial = ready.serial;
        if (chkAutoScrcpy.checked && !ready.scrcpyRunning) {
          launchScrcpy(ready);
        }
        if (!sourceImage && !isLiveMode) {
          startLiveMode();
        }
      }
    } else if (unauth) {
      activeDevice = null;
      lastKnownConnectedSerial = null;
      adbDot.className = "adb-dot warn";
      adbStatusText.textContent = `Phone unauthorized — accept USB debugging prompt`;
      stopLiveMode();
    } else {
      activeDevice = null;
      lastKnownConnectedSerial = null;
      adbDot.className = "adb-dot";
      adbStatusText.textContent = "No phone connected (plug in USB / ADB)";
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
  btnAdbScrcpy.disabled = !ready;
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

btnAdbScrcpy.addEventListener("click", () => launchScrcpy());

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

init();
