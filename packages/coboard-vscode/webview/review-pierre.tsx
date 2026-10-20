import { useMemo } from "react";
import { parsePatchFiles } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import type { DiffProps } from "./review-diff";
import { lapPatch } from "./review-patch";
import { reviewDiffCSS } from "./review-theme";

export default function PierreDiff(props: DiffProps): JSX.Element {
    const fileDiff = useMemo(() => {
        const file = parsePatchFiles(lapPatch(props.text), undefined, true)[0]?.files[0];
        if (!file) throw new Error("Recorded diff has no file.");
        file.name = props.path;
        return file;
    }, [props.text, props.path]);
    const selected = props.selected;
    const selectedLines = selected?.side && selected.start !== undefined && selected.end !== undefined ? {
        side: selected.side === "before" ? "deletions" as const : "additions" as const,
        start: selected.start, end: selected.end,
    } : null;
    return <div className="cb-review-pierre" aria-label="Recorded diff">
        <FileDiff fileDiff={fileDiff} selectedLines={selectedLines} options={{
            theme: "baukasten", themeType: "light", preferredHighlighter: "shiki-js",
            diffStyle: "unified", overflow: "wrap", disableFileHeader: true,
            hunkSeparators: "line-info", lineDiffType: "word",
            unsafeCSS: reviewDiffCSS + (props.hideLeadingSeparator ? "\n[data-separator-first] { display: none; }" : ""),
            tokenizeMaxLength: 250000, tokenizeMaxLineLength: 2000,
            lineHoverHighlight: props.onLine ? "number" : "disabled",
            onLineNumberClick: props.onLine ? ({ lineType, lineNumber, event }) => {
                props.onLine!(lineType === "change-deletion" ? "before" : "after", lineNumber, event.shiftKey);
            } : undefined,
            onPostRender: props.onLine ? (node) => {
                // Pierre gutters are divs. Preserve the old viewer's keyboard
                // comment controls as well as its click / shift-click behavior.
                const root = node.shadowRoot ?? node;
                for (const gutter of root.querySelectorAll<HTMLElement>("[data-column-number]")) {
                    const type = gutter.dataset.lineType;
                    if (type !== "change-deletion" && type !== "change-addition") continue;
                    const side = type === "change-deletion" ? "before" : "after";
                    const line = Number(gutter.dataset.columnNumber);
                    gutter.tabIndex = 0;
                    gutter.setAttribute("role", "button");
                    gutter.setAttribute("aria-label", `Comment on ${side} line ${line}`);
                    gutter.setAttribute("aria-pressed", String(selected?.side === side &&
                        line >= (selected.start ?? Infinity) && line <= (selected.end ?? -1)));
                    gutter.onkeydown = (event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        props.onLine!(side, line, event.shiftKey);
                    };
                }
            } : undefined,
        }} />
    </div>;
}
