import { Button } from "baukasten-ui/core";
import { useMemo } from "react";
import type { ReviewTarget } from "coboard/review";
import { highlightDiff } from "./highlight";

export function Diff(props: {
    text: string;
    path: string;
    selected?: ReviewTarget | null;
    onLine?: (side: "before" | "after", line: number, extend: boolean) => void;
}): JSX.Element {
    const rows = useMemo(() => highlightDiff(props.text, props.path), [props.text, props.path]);
    return (
        <div className="cb-diff" aria-label="Recorded diff">
            {rows.map((row, i) => {
                const selected = row.side === props.selected?.side && row.line !== undefined &&
                    row.line >= (props.selected?.start ?? Infinity) && row.line <= (props.selected?.end ?? -1);
                return (
                    <div key={i} className={`cb-diff-row cb-diff-${row.kind}${selected ? " cb-diff-selected" : ""}`}>
                        {row.line !== undefined && props.onLine ? (
                            <Button variant="ghost" size="sm" className="cb-diff-number"
                                aria-label={`Comment on ${row.side} line ${row.line}`} aria-pressed={selected}
                                onClick={(e) => props.onLine!(row.side!, row.line!, e.shiftKey)}>
                                {row.kind === "add" ? "+" : "−"}{row.line}
                            </Button>
                        ) : row.line !== undefined ? <span className="cb-diff-number">{row.kind === "add" ? "+" : "−"}{row.line}</span> : null}
                        <span className="cb-diff-text">{row.text ? row.tokens.map((token, j) =>
                            <span key={j} className={`cb-syntax-${token.kind}`}>{token.text}</span>
                        ) : " "}</span>
                    </div>
                );
            })}
        </div>
    );
}
