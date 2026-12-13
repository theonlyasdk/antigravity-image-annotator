# Image Annotator for Antigravity

An interactive side-pane **MCP App** plugin for **Google Antigravity** to annotate screenshots, drop numbered positional comments, and mirror/snapshot connected Android devices via **ADB** and **`scrcpy`**.

## Preview

![Image Annotator Demo](docs/demo.gif)

### Annotated Canvas & Positional Comments
![Annotated Screenshot](docs/screenshot-annotated.png)

### Initial Dropzone & ADB Phone Bar
![Dropzone View](docs/screenshot-dropzone.png)

## Features

- **Positional Comment Pins (`P`)**: Click anywhere on an image to drop numbered pins (`1`, `2`, `3`...) with auto-focused comment boxes and exact `%` / `px` coordinates. Drag pins to reposition.
- **Drawing & Editing Tools**:
  - **Move (`V`)**: Select, drag, or delete (`Delete` / `Backspace`) existing annotations and pins.
  - **Arrow (`A`)**, **Box (`R`)**, **Circle (`O`)**, **Pen (`D`)**, **Highlighter (`H`)**, **Text (`T`)**
  - **Blur / Redact (`B`)**: Pixelate sensitive regions in screenshots.
  - **Crop (`C`)**: Crop the image while automatically shifting existing pins and annotations.
- **Zoom & History**: Zoom (`-`, `Fit`, `+`) and 50-step **Undo / Redo** (`Ctrl+Z` / `Ctrl+Shift+Z`).
- **Chat Integration**:
  - **Attach to Next Message**: Attaches structured positional comments and the annotated PNG (`annotator://latest/image.png`) to your next Antigravity chat prompt via `updateModelContext`.
  - **Send to Chat**: Posts the annotated summary directly into the conversation.
  - **Copy PNG** & **Download**: Export to clipboard or disk anytime.
- **ADB & `scrcpy` Phone Mirroring**:
  - Automatically detects connected Android devices via `adb devices -l`.
  - Optionally auto-launches a native **`scrcpy`** window when a phone connects.
  - Streams a **Live Screen** preview right inside the side pane and lets you click **Snapshot Phone** to freeze a frame onto the annotation canvas.

## Prerequisites

- **Node.js** 18+ (tested on Node 26)
- **Optional (for Android phone mirroring/snapshots)**: [`adb`](https://developer.android.com/tools/adb) and [`scrcpy`](https://github.com/Genymobile/scrcpy) installed and available on `PATH`.

## Installation

1. Clone this repository into your Antigravity plugins directory:

   ```bash
   git clone https://github.com/theonlyasdk/antigravity-image-annotator.git ~/.gemini/config/plugins/image-annotator
   ```

   On Windows PowerShell:

   ```powershell
   git clone https://github.com/theonlyasdk/antigravity-image-annotator.git "$env:USERPROFILE\.gemini\config\plugins\image-annotator"
   ```

2. Install dependencies and build the single-file UI bundle:

   ```bash
   cd ~/.gemini/config/plugins/image-annotator
   npm install
   npm run build:ui
   ```

3. Open **Image Annotator** from the side pane's **`+`** menu in Antigravity (or ask the agent to open it).

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `V` | Move / Select |
| `P` | Positional Comment Pin |
| `A` | Arrow |
| `R` | Rectangle / Box |
| `O` | Circle / Ellipse |
| `D` | Freehand Pen |
| `H` | Highlighter |
| `B` | Blur / Redact |
| `T` | Text Label |
| `C` | Crop |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` / `Ctrl+Y` | Redo |
| `Delete` / `Backspace` | Delete selected annotation or pin |

## Project Structure

- `plugin.json` — Antigravity plugin manifest
- `mcp_config.json` — MCP server configuration (`annotator`)
- `server.mjs` — Node.js MCP server (`open_annotator`, `get_session`, `save_session`, `adb_status`, `adb_screenshot`, `adb_launch_scrcpy`)
- `src/index.html` & `src/app.js` — Canvas editor, positional comments UI, and ADB/scrcpy integration
- `build-ui.mjs` — Bundles the UI into a self-contained `dist/app.html` using `esbuild`

## License

[MIT](LICENSE)
