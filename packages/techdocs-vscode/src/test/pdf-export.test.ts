import * as assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { findPdfBrowser, pdfDocument, renderPdf } from "../pdf-export";

test("PDF wrapper keeps document markup inside its sandbox, including script terminators", () => {
    const page = '<h1>Résumé</h1><script>window.label="</script><script>injected()</script>";</script>';
    const html = pdfDocument(page, { tokens: "", defaults: "" }, {
        "--vscode-foreground": "#123456",
        "--vscode-danger": "red;} body{display:none",
    });
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1, "page scripts must not escape into the print wrapper");
    const frame: { srcdoc?: string } = {};
    runInNewContext(scripts[0][1], {
        document: { querySelector: () => frame }, addEventListener: () => {},
    });
    assert.ok(frame.srcdoc?.includes(page));
    assert.ok(frame.srcdoc?.includes("--vscode-foreground: #123456"));
    assert.ok(!frame.srcdoc?.includes(";} body{"), "theme values cannot escape their declaration");
    assert.match(html, /sandbox="allow-scripts"/);
    assert.doesNotMatch(html, /allow-same-origin/);
});

test("missing PDF browser gives an actionable configuration error", async () => {
    await assert.rejects(findPdfBrowser("/missing-techdocs-browser/executable"), /techdocs\.pdfBrowserPath/);
});

test("a failed browser launch rejects without producing a PDF", async () => {
    await assert.rejects(renderPdf("/missing-techdocs-browser/executable", "<h1>Example</h1>"), /ENOENT/);
});
