import { Component, lazy, Suspense, type ReactNode } from "react";
import type { ReviewTarget } from "coboard/review";

export interface DiffProps {
    text: string;
    path: string;
    /** Paired region headings already separate these blocks. */
    hideLeadingSeparator?: boolean;
    selected?: ReviewTarget | null;
    onLine?: (side: "before" | "after", line: number, extend: boolean) => void;
}

const PierreDiff = lazy(() => import("./review-pierre"));

class DiffBoundary extends Component<{ children: ReactNode; text: string }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() {
        return this.state.failed ? <>
            <p className="cb-review-error" role="status">Diff viewer unavailable. Recorded text is shown below; file comments remain available.</p>
            <pre className="cb-review-diff-fallback">{this.props.text}</pre>
        </> : this.props.children;
    }
}

export function Diff(props: DiffProps): JSX.Element {
    return <DiffBoundary key={props.path + props.text} text={props.text}>
        <Suspense fallback={<p className="cb-muted" role="status">Loading diff viewer…</p>}>
            <PierreDiff {...props} />
        </Suspense>
    </DiffBoundary>;
}
