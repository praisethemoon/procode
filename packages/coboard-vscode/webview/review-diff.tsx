import { Button } from "baukasten-ui/core";
import type { ReviewTarget } from "coboard/review";
import { diffLines } from "../src/review";

export function Diff(props: {
    text: string;
    selected?: ReviewTarget | null;
    onLine?: (side: "before" | "after", line: number, extend: boolean) => void;
}): JSX.Element {
    return (
        <div className="cb-diff" aria-label="Recorded diff">
            {diffLines(props.text).map((row, i) => {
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
                        <span className="cb-diff-text">{row.text || " "}</span>
                    </div>
                );
            })}
        </div>
    );
}
