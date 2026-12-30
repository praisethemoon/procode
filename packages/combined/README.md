# Procode

Work with coding agents in VS Code. Start with a ticket, answer questions
as the agent works, then review the changes and the decisions behind them.

![A project in the Procode Board](https://raw.githubusercontent.com/praisethemoon/procode/master/assets/coboard.webp)

## Get started

1. Open your project in VS Code. For Claude Code or Codex, run **procode: Set Up MCP** from the Command Palette, then restart your agent.
2. Run **procode: Add Skills** to choose the workflows your agent should follow.

## What you can do

- **Board** tracks tickets, acceptance criteria and review sessions.
- **Ask** lets agents send questions to a VS Code tab while they work.
- **Lap History** shows each recorded edit and why the agent made it.
- **Code review** sends a Git diff to the reviewers you choose, with or without a ticket.
- **Knowledge** searches local copies of documentation, source code and papers.
- **techdocs** displays pages your agent writes for you.

Ask is on by default. To turn it off, open **procode: Choose MCP Servers…**
or set `"procode.mcp.ask": false` in VS Code settings.
[How Ask works](https://github.com/praisethemoon/procode/blob/master/docs.md#ask)

For reviews, install an ACP adapter and run **procode: Configure Code Reviewers**.
[Reviewer setup](https://github.com/praisethemoon/procode/blob/master/docs.md#codereview)

For Codex, run `npm install -g @agentclientprotocol/codex-acp` and restart
VS Code. The adapter uses your existing ChatGPT sign-in.

## What runs on your machine

Platform packages include the `lap` and `kb` command-line tools. Procode puts
them in `~/.procode/bin` unless you configure your own builds. You can remove
that folder after uninstalling. The universal package requires
[separate CLI builds](https://github.com/praisethemoon/procode/blob/master/docs.md#build-and-install).

VS Code starts the Board, Knowledge, techdocs and code review MCP servers
on demand. Ask listens on `127.0.0.1` while enabled. Turning it off cancels
pending questions. For Claude Code or Codex, rerun **procode: Set Up MCP**
after changing servers to update the project's `.mcp.json` or `.codex/config.toml`.

Procode has no telemetry. Knowledge fetches URLs you add. Review agents may
send diffs and ticket details to their model providers.

[Documentation](https://github.com/praisethemoon/procode/blob/master/docs.md) · [Source and MIT license](https://github.com/praisethemoon/procode)
