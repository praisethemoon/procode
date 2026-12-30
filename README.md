# Procode

Work with coding agents in VS Code. Start with a ticket, answer questions
as the agent works, then review the changes and the decisions behind them.

![A project in the Procode Board](assets/coboard.webp)

## Get started

1. Install the [VSIX for your platform](https://github.com/praisethemoon/procode/releases) with **Extensions: Install from VSIX…**.
2. Open your project in VS Code. For Claude Code or Codex, run **procode: Set Up MCP** from the Command Palette, then restart your agent.
3. Run **procode: Add Skills** to choose the workflows your agent should follow.

## What you can do

- **Board** tracks tickets, acceptance criteria and review sessions.
- **Ask** lets agents send questions to a VS Code tab while they work.
- **Lap History** shows each recorded edit and why the agent made it.
- **Code review** sends a Git diff to the reviewers you choose, with or without a ticket.
- **Knowledge** searches local copies of documentation, source code and papers.
- **techdocs** displays pages your agent writes for you.

Ask is on by default. To turn it off, open **procode: Choose MCP Servers…**
or set `"procode.mcp.ask": false` in VS Code settings.
[How Ask works](docs.md#ask)

For reviews, install an ACP adapter and run **procode: Configure Code Reviewers**.
[Reviewer setup](docs.md#codereview)

[Documentation](docs.md) · [Build from source](docs.md#build-and-install) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
