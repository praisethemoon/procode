import { registerCustomCSSVariableTheme } from "@pierre/diffs";

// CSS-variable syntax colors follow the host's Baukasten palette live, including
// theme switches. No computed color snapshots or independent Pierre palette.
registerCustomCSSVariableTheme("baukasten", {
    foreground: "var(--bk-color-foreground)",
    background: "var(--bk-color-background)",
    "token-comment": "var(--bk-color-foreground-muted)",
    "token-keyword": "var(--bk-color-link)",
    "token-string": "color-mix(in srgb, var(--bk-color-success) 60%, var(--bk-color-foreground))",
    "token-string-expression": "color-mix(in srgb, var(--bk-color-success) 60%, var(--bk-color-foreground))",
    "token-constant": "color-mix(in srgb, var(--bk-color-info) 60%, var(--bk-color-foreground))",
    "token-parameter": "var(--bk-color-foreground)",
    "token-function": "color-mix(in srgb, var(--bk-color-warning) 50%, var(--bk-color-foreground))",
    "token-punctuation": "var(--bk-color-foreground)",
    "token-link": "var(--bk-color-link)",
    "token-inserted": "var(--bk-color-success)",
    "token-deleted": "var(--bk-color-danger)",
    "token-changed": "var(--bk-color-warning)",
});

// Static application CSS enters Pierre's shadow root; no review text enters CSS.
export const reviewDiffCSS = `
:host {
    color-scheme: inherit;
    --diffs-bg: var(--bk-color-background);
    --diffs-fg: var(--bk-color-foreground);
    --diffs-fg-number-override: var(--bk-color-foreground-muted);
    --diffs-fg-number-addition-override: var(--bk-color-foreground-muted);
    --diffs-fg-number-deletion-override: var(--bk-color-foreground-muted);
    --diffs-addition-color-override: var(--bk-color-success);
    --diffs-deletion-color-override: var(--bk-color-danger);
    --diffs-modified-color-override: var(--bk-color-warning);
    --diffs-bg-addition-override: color-mix(in srgb, var(--bk-color-success) 12%, var(--bk-color-background));
    --diffs-bg-deletion-override: color-mix(in srgb, var(--bk-color-danger) 12%, var(--bk-color-background));
    --diffs-bg-addition-emphasis-override: color-mix(in srgb, var(--bk-color-success) 25%, var(--bk-color-background));
    --diffs-bg-deletion-emphasis-override: color-mix(in srgb, var(--bk-color-danger) 25%, var(--bk-color-background));
    --diffs-bg-selection-override: color-mix(in srgb, var(--bk-color-primary) 20%, var(--bk-color-background));
    --diffs-bg-selection-number-override: var(--bk-color-selected);
    --diffs-bg-hover-override: var(--bk-color-list-hover);
    --diffs-bg-separator-override: var(--bk-color-background-secondary);
    --diffs-font-family: var(--bk-font-family-mono);
    --diffs-font-size: var(--bk-font-size-sm);
    --diffs-line-height: var(--bk-line-height-relaxed);
}
[data-code] { padding-top: var(--bk-spacing-0); }
[data-column-number][role="button"] { cursor: pointer; }
[data-column-number]:focus-visible {
    outline: var(--bk-border-width-2) solid var(--bk-color-border-focus);
    outline-offset: calc(-1 * var(--bk-border-width-2));
}
`;
