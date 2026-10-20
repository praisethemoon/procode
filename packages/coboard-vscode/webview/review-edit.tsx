import { Button } from "baukasten-ui/core";
import { useEffect, useRef, useState } from "react";
import { Diff, type DiffProps } from "./review-diff";
import { loadEdit } from "./review-edit-rpc";

/* Start near the viewport so a long session does not spawn a CLI process
 * for every edit. The parent keys this component by the immutable hash. */
export function EditDiff(props: Omit<DiffProps, "text"> & { hash: string }): JSX.Element {
    const ref = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(false), [attempt, setAttempt] = useState(0);
    const [diff, setDiff] = useState<string>(), [error, setError] = useState("");
    useEffect(() => {
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
        }, { rootMargin: "300px" });
        if (ref.current) observer.observe(ref.current);
        return () => observer.disconnect();
    }, []);
    useEffect(() => {
        if (!visible) return;
        const controller = new AbortController();
        setError("");
        loadEdit(props.hash, controller.signal).then(
            (text) => { if (!controller.signal.aborted) setDiff(text); },
            (e: Error) => { if (!controller.signal.aborted) setError(e.message); },
        );
        return () => controller.abort();
    }, [props.hash, visible, attempt]);
    return <div ref={ref}>
        {error ? <><p role="alert" className="cb-review-error">{error}</p>
            <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry edit</Button></> :
            diff === undefined ? <p role="status" className="cb-muted">{visible ? "Loading edit…" : "Edit loads when scrolled into view."}</p> :
            diff === "" ? <p className="cb-muted">This edit has no changed lines.</p> : <Diff {...props} text={diff} />}
    </div>;
}
