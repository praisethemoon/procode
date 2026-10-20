import { listen, send } from "./rpc";

let next = 0, active = 0;
const queue: (() => void)[] = [];
const pending = new Map<string, (diff?: string, error?: string) => void>();
// Only small, immutable edit replacements; never cache entire file snapshots.
const cache = new Map<string, string>();
function drain(): void {
    while (active < 2 && queue.length) queue.shift()!();
}
listen((m) => {
    if (m.type === "reviewEdit") pending.get(m.request)?.(m.diff, m.error);
});

export function loadEdit(hash: string, signal: AbortSignal): Promise<string> {
    const cached = cache.get(hash);
    if (cached !== undefined) return Promise.resolve(cached);
    return new Promise((resolve, reject) => {
        queue.push(() => {
            if (signal.aborted) { reject(new Error("Canceled")); return; }
            active++;
            const request = `edit-${++next}`;
            const timer = setTimeout(() => finish(undefined, "Edit loading timed out. Retry to load it again."), 30000);
            const finish = (diff?: string, error?: string) => {
                clearTimeout(timer); pending.delete(request); active--;
                if (error || diff === undefined) reject(new Error(error ?? "Lap returned no diff."));
                else {
                    // Bound both entry count and total retained replacement text.
                    if (diff.length <= 250000) {
                        cache.set(hash, diff);
                        while (cache.size > 32 || [...cache.values()].reduce((n, v) => n + v.length, 0) > 1000000) {
                            cache.delete(cache.keys().next().value!);
                        }
                    }
                    resolve(diff);
                }
                drain();
            };
            pending.set(request, finish);
            send({ type: "reviewEdit", request, hash });
        });
        drain();
    });
}
