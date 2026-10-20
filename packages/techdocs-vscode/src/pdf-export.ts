import { printBrowser } from "./print-browser";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { frameDocument, themeCss, THEME_SLOT, type FrameParts } from "./frame";

export async function findPdfBrowser(configured = ""): Promise<string> {
    const candidates = configured ? [configured] : process.platform === "darwin" ? [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ] : process.platform === "win32" ? ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"].flatMap((key) =>
        process.env[key] ? [path.join(process.env[key]!, "Google/Chrome/Application/chrome.exe"),
            path.join(process.env[key]!, "Microsoft/Edge/Application/msedge.exe")] : []) : [
        "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge",
    ];
    for (const candidate of candidates) {
        try { await fs.access(candidate, fs.constants.X_OK); return candidate; } catch { /* try another browser */ }
    }
    throw new Error("PDF export needs Chrome, Edge or Chromium on the extension host. Install one or set techdocs.pdfBrowserPath to its executable.");
}

/* Keep page scripts in the same opaque-origin sandbox as the viewer. The
 * print wrapper accepts only its frame's size; it has no file or host bridge. */
export function pdfDocument(html: string, parts: FrameParts, vars: Record<string, string>): string {
    const sizeBridge = `<script>addEventListener('load',function(){
      function size(){parent.postMessage({type:'print-size',height:Math.max(document.body.scrollHeight,document.documentElement.scrollHeight)},'*');}
      new ResizeObserver(size).observe(document.body);size();
    });</script>`;
    const doc = frameDocument(html, parts).replace(THEME_SLOT, themeCss(vars)).replace(/<\/head>/i, sizeBridge + "</head>");
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-src 'self' about: data:;">
<style>@page { margin: 12mm; } html,body{margin:0;padding:0;} iframe{display:block;width:100%;border:0;height:1px;} @media print{html,body{overflow:visible;} *{-webkit-print-color-adjust:exact;print-color-adjust:exact;}}</style>
</head><body><iframe sandbox="allow-scripts" title="Document"></iframe><script>
var frame=document.querySelector('iframe');
addEventListener('message',function(e){if(e.source===frame.contentWindow&&e.data&&e.data.type==='print-size'&&Number.isFinite(e.data.height)){frame.style.height=Math.max(1,e.data.height)+'px';window.__techdocsPrintReady=true;}});
frame.srcdoc=${JSON.stringify(doc).replace(/</g, "\\u003c")};
</script></body></html>`;
}

/* Output is staged in an isolated temporary profile. The caller writes the
 * verified PDF only after rendering succeeds, so failures never clobber it. */
export async function renderPdf(browser: string, document: string): Promise<Buffer> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "techdocs-pdf-"));
    try {
        const source = path.join(dir, "page.html");
        await fs.writeFile(source, document, "utf8");
        return await printBrowser(browser, path.join(dir, "profile"), pathToFileURL(source).href);
    } finally {
        await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
}
