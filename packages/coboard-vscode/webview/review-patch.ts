/* Lap's display format adds indentation and a separator after each marker.
 * Convert only that framing; hunk positions and source bytes stay historical.
 * Use a fixed patch filename, then set the real name on the parsed metadata:
 * paths containing newlines or patch syntax must never inject another file. */
export function lapPatch(text: string): string {
    const body: string[] = [];
    let before = 0, after = 0, hunks = 0;
    for (const raw of text.split("\n")) {
        const line = raw.startsWith("    ") ? raw.slice(4) : raw;
        const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@$/.exec(line);
        if (header) {
            if (before || after) throw new Error("Incomplete recorded diff hunk.");
            before = Number(header[2] ?? 1);
            after = Number(header[4] ?? 1);
            body.push(line);
            hunks++;
        } else if (line.startsWith("- ") && before > 0) {
            body.push("-" + line.slice(2));
            before--;
        } else if (line.startsWith("+ ") && after > 0) {
            body.push("+" + line.slice(2));
            after--;
        } else if (line !== "") {
            throw new Error("Unrecognized recorded diff line.");
        }
    }
    if (!hunks || before || after) throw new Error("Incomplete recorded diff.");
    return "--- source\n+++ source\n" + body.join("\n") + "\n";
}
