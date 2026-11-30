# Wheatley

A side panel for Claude Code that shows only the progress comments Claude writes while it works, as a bulleted list with timestamps.
Tool calls, thinking, code blocks, diffs and other output are filtered out, and each new request appears as a heading.

## Usage

- The panel opens automatically when a session starts (in a wide enough terminal window).
- `/wheatley` opens the panel manually.

## Installation

At the prompt of a Claude Code terminal session:

    /plugin install wheatley --marketplace Gauteweb/skills

From a shell:

    claude plugin install wheatley --marketplace Gauteweb/skills

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `Gauteweb/skills`, then Add plugin.

Requires Claude Code 2.1.287 or later.

## Author

[Gauteweb](https://github.com/Gauteweb)

## License

MIT, see [LICENSE](LICENSE).
