/* The webview that holds a page's frame. Pure: the host hands it the
 * frame's document with a message, and it does three things — fills the
 * theme slot from its own --vscode-* variables, loads the frame, and sends the
 * frame new variables when the theme changes.
 *
 * THE WEBVIEW'S POLICY ALLOWS INLINE SCRIPT, AND HAS TO. A srcdoc frame
 * inherits its parent's content security policy, so a nonce-only script-src
 * here would stop every script in every page, the bridge included. What
 * the webview itself runs is only this file's script; the page's markup
 * never becomes part of this document — it travels in a message and is set as
 * the frame's srcdoc.
 *
 * FRAME MESSAGES ONLY UPDATE THE CACHED SELECTION. Clipboard writes and
 * export requests originate in this viewer's controls, native copy events or
 * host commands. A page message alone cannot write to the clipboard.
 */

import { ZOOM_STEPS } from "./zoom";
import { FRAME_SANDBOX, THEME_SLOT, themeCss } from "./frame";

export const VIEWER_CSP = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "script-src 'unsafe-inline'",
    "img-src data:",
    "media-src data:",
    "font-src data:",
    "frame-src 'self' about: data:",
].join("; ");

/* The same themeCss the tests exercise, carried into the webview as source so
 * there is one implementation of what may reach the frame. */
const THEME_CSS_SOURCE = themeCss.toString();

export function viewerHtml(title: string, tokens = ""): string {
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${VIEWER_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<style>${tokens.replace(/<\/style/gi, "<\\/style")}</style>
<style>
html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; background: var(--bk-color-background); color: var(--bk-color-foreground); font-family: var(--bk-font-family-sans); }
body { display: grid; grid-template-rows: minmax(0, 1fr) auto; }
iframe { display: block; border: 0; width: 100%; height: 100%; min-height: 0; background: transparent; }
.toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: var(--bk-gap-xs); padding: var(--bk-padding-sm); border-top: var(--bk-border-width-1) solid var(--bk-color-border); background: var(--bk-color-background-secondary); font-size: var(--bk-font-size-sm); }
.title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.actions { display: flex; align-items: center; flex-wrap: wrap; gap: var(--bk-gap-xs); }
button { font: inherit; color: var(--bk-color-foreground); background: transparent; border: var(--bk-border-width-1) solid transparent; border-radius: var(--bk-radius-sm); padding: var(--bk-padding-xs); cursor: pointer; }
button:hover:enabled { background: var(--bk-color-list-hover); }
button:focus-visible { outline: var(--bk-border-width-1) solid var(--bk-color-border-focus); }
button:disabled { opacity: var(--bk-opacity-disabled); cursor: default; }
#feedback { color: var(--bk-color-foreground-muted); }
@media (max-width: 600px) { .title { flex-basis: 100%; } }
</style>
</head>
<body>
<iframe id="page" title="${esc(title)}" sandbox="${FRAME_SANDBOX}"></iframe>
<footer class="toolbar" role="toolbar" aria-label="Document controls">
<span class="title" title="${esc(title)}">${esc(title)}</span>
<div class="actions">
<button id="out" aria-label="Zoom out" title="Zoom out">−</button>
<button id="zoom" aria-label="Reset zoom to 100%" title="Reset zoom to 100%">100%</button>
<button id="in" aria-label="Zoom in" title="Zoom in">+</button>
<button id="pdf">Export PDF…</button>
<span id="feedback" role="status" aria-live="polite"></span>
</div>
</footer>
<script>
(function () {
  var vscode = acquireVsCodeApi();
  var frame = document.getElementById("page");
  var SLOT = ${JSON.stringify(THEME_SLOT)};
  var themeCss = ${THEME_CSS_SOURCE};
  var doc = null, selection = "";
  var steps = ${JSON.stringify(ZOOM_STEPS)}, saved = vscode.getState ? vscode.getState() : null;
  var zoom = saved && steps.includes(saved.zoom) ? saved.zoom : 100;
  var feedback = document.getElementById("feedback"), pdf = document.getElementById("pdf");
  function applyZoom() {
    document.getElementById("zoom").textContent = zoom + "%";
    document.getElementById("out").disabled = zoom === steps[0];
    document.getElementById("in").disabled = zoom === steps[steps.length - 1];
    if (frame.contentWindow) frame.contentWindow.postMessage({ type: "bk-zoom", level: zoom }, "*");
    if (vscode.setState) vscode.setState({ zoom: zoom });
  }
  function copySelection() {
    if (!selection) { feedback.textContent = "Select text in the document first."; return; }
    vscode.postMessage({ type: "copySelection", text: selection });
  }
  document.getElementById("out").onclick = function () { zoom = steps[Math.max(0, steps.indexOf(zoom) - 1)]; applyZoom(); };
  document.getElementById("in").onclick = function () { zoom = steps[Math.min(steps.length - 1, steps.indexOf(zoom) + 1)]; applyZoom(); };
  document.getElementById("zoom").onclick = function () { zoom = 100; applyZoom(); };
  // VS Code's Edit > Copy targets this outer document. Supply the iframe's
  // selection only while it owns focus, without replacing toolbar selections.
  document.addEventListener("copy", function (e) {
    if (!e.isTrusted || e.defaultPrevented || !e.clipboardData ||
        document.activeElement !== frame || !selection) return;
    e.clipboardData.setData("text/plain", selection);
    e.preventDefault();
  });
  pdf.onclick = function () { pdf.disabled = true; feedback.textContent = "Exporting…"; vscode.postMessage({ type: "exportPdf", vars: vars() }); };
  frame.onload = function () { retheme(); applyZoom(); };
  applyZoom();
  function vars() {
    var style = document.documentElement.style, out = {};
    for (var i = 0; i < style.length; i++) {
      var name = style[i];
      if (name.indexOf("--vscode-") === 0) out[name] = style.getPropertyValue(name);
    }
    return out;
  }
  function kind() { return document.body.getAttribute("data-vscode-theme-kind") || ""; }
  function render() {
    if (doc === null) return;
    selection = "";
    frame.srcdoc = doc.split(SLOT).join(themeCss(vars()));
  }
  function retheme() {
    if (frame.contentWindow) frame.contentWindow.postMessage({ type: "bk-theme", css: themeCss(vars()), kind: kind() }, "*");
  }
  window.addEventListener("message", function (e) {
    var m = e.data;
    if (e.source === frame.contentWindow) {
      if (m && m.type === "bk-selection" && typeof m.text === "string" && m.text.length <= 1000000) {
        selection = m.text;
      }
      return;
    }
    if (m && m.type === "copySelection") copySelection();
    if (m && m.type === "exportResult") { pdf.disabled = false; feedback.textContent = m.error || (m.canceled ? "Export canceled." : "PDF saved."); }
    if (m && m.type === "copyResult") feedback.textContent = m.error || "Copied.";
    if (m && m.type === "load" && typeof m.doc === "string") { doc = m.doc; render(); }
  });
  var watch = new MutationObserver(retheme);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
  watch.observe(document.body, { attributes: true, attributeFilter: ["class", "data-vscode-theme-kind"] });
  vscode.postMessage({ type: "ready" });
})();
</script>
</body>
</html>`;
}
