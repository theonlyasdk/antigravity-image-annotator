# Image Annotator for Antigravity

An interactive side-pane **MCP App** plugin for **Google Antigravity** to annotate screenshots, drop numbered positional comments, compare images, and mirror/control connected Android devices via **ADB**.

## Preview

![Image Annotator Demo](docs/demo.gif)

### Annotated Canvas & Positional Comments
![Annotated Screenshot](docs/screenshot-annotated.png)

### Initial Dropzone
![Dropzone View](docs/screenshot-dropzone.png)

## Features

- **Positional Comments (`Pin`, `Box`, `Arrow`)**:
  - **Pin (`P`)**: Click anywhere to drop a numbered pin (`1`, `2`, `3`...) with an auto-focused comment box and exact `%` / `px` coordinates.
  - **Box (`R` / `U`)**: Drag an area box with a numbered badge and auto-focused area comment.
  - **Arrow (`A`)**: Drag a pointer arrow with a centered numbered badge and auto-focused comment.
- **Precision Editing Tools**:
  - **Move (`V`)**: Select, drag, and resize Box corners / Arrow endpoints, or press `Delete` to remove.
  - **Circle (`O`)**, **Pen (`D`)**, **Highlighter (`H`)**, **Blur / Redact (`B`)**, **Text (`T`)**, **Crop (`C`)**
  - **Magnifier / Loupe (`M`)**: Drag a `2.2×` zoomed circular callout over fine UI details.
  - **Eyedropper (`I`) & Custom Color**: Sample any pixel color directly from the image.
- **Photoshop-Style Viewport**:
  - **Mouse Wheel** zoom around cursor (`10%`–`600%`), **Space + Drag** / **Middle-click Drag** pan, `0` Fit, `1` `100%`, `[` / `]` stroke size.
  - Pale checkerboard background (toggleable in Settings) and image drop shadow.
- **Multi-Image Tabs & Split Compare**:
  - Open multiple images (`+ New Image`), drag tabs to reorder, middle-click to close, and click **Attach all N images to Next Message** (`Ctrl+Enter`) to send all annotated PNGs and comments together.
  - **Compare**: Side-by-side draggable split-slider diff between any two open image tabs.
- **Android / ADB Integration**:
  - Automatically detects connected Android devices silently in the background (no console windows; hidden when no device is connected).
  - Supports multi-device switching, **Live Screen** preview with **tap & swipe** (`adb shell input`), and one-click **Snapshot Phone**.
- **Persistent Settings**: Preferences (`New tab on paste`, `Clear tabs after attach`, `Disable checkerboard`, `Disable Android capture`) persist across reloads.

## Prerequisites

- **Node.js** 18+ (tested on Node 26)
- **Optional (for Android device capture)**: [`adb`](https://developer.android.com/tools/adb) installed and available on `PATH`.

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
| `V` | Move / Select / Resize |
| `P` | Positional Comment Pin |
| `A` | Arrow Comment |
| `R` / `U` | Area Comment Box |
| `O` | Circle / Ellipse |
| `D` | Freehand Pen |
| `H` | Highlighter |
| `B` | Blur / Redact |
| `M` | Magnifier Loupe |
| `I` | Eyedropper Color Picker |
| `T` | Text Label |
| `C` | Crop |
| `[` / `]` | Decrease / Increase Stroke Size |
| `Wheel` / `+` / `-` | Zoom In / Out |
| `0` / `1` | Fit to View / 100% |
| `Space + Drag` | Pan Canvas |
| `Middle-click Tab` | Close Tab |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / Redo |
| `Ctrl+C` / `Ctrl+S` | Copy PNG / Download PNG |
| `Ctrl+O` / `Ctrl+Enter` | Load Image / Attach to Next Message |
| `Delete` / `Backspace` | Delete Selected Annotation or Comment |
| `Esc` | Deselect / Close Dialogs |

## Project Structure

- `plugin.json` — Antigravity plugin manifest
- `mcp_config.json` — MCP server configuration (`annotator`)
- `server.mjs` — Node.js MCP server (`open_annotator`, `get_session`, `save_session`, `save_settings`, `adb_status`, `adb_screenshot`, `adb_input`)
- `src/index.html` & `src/app.js` — Canvas editor, positional comments UI, and ADB integration
- `build-ui.mjs` — Bundles the UI into a self-contained `dist/app.html` using `esbuild`

## License

[MIT](LICENSE)
