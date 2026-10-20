import type { ReviewAction } from "../src/protocol";
import { listen, send } from "./rpc";

let next = 0;
const pending = new Map<string, { resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();

listen((m) => {
    if (m.type !== "reviewResult") return;
    const request = pending.get(m.request);
    if (!request) return;
    clearTimeout(request.timer);
    pending.delete(m.request);
    if (m.error) request.reject(new Error(m.error));
    else request.resolve();
});

/* Clear a draft only after the host acknowledges the durable append. */
export function submitReview(action: ReviewAction): Promise<void> {
    const request = `feedback-${++next}`;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            pending.delete(request);
            reject(new Error("No confirmation received. Refresh and check whether your feedback was saved before retrying; your draft is retained."));
        }, 30000);
        pending.set(request, { resolve, reject, timer });
        send({ type: "reviewAction", request, action });
    });
}
