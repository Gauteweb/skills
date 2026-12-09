# Wheatley

A side panel for Claude Code that shows only the progress comments Claude writes while it works, as a bulleted list with timestamps.
Tool calls, thinking, code blocks, diffs and other output are filtered out, and each new request appears as a heading.

- The latest request is drawn bright; older ones turn grey once a new one arrives, with how long each took.
- The time is shown once per step, and the final answer of a request is marked with a green ✓.
- Markdown marks are stripped, and `inline code` is shown in colour.
- When a request is done and it has been quiet for 5 minutes, Wheatley writes a short recap of where things stand, in its own yellow box.
- After 15 quiet minutes Wheatley pipes up in the panel to remind you he is still there.
- A yellow box at the top counts the requests you have written (dialogs), how long the session has run and how full the context window is (green, yellow from 50 %, red from 80 %).
- Wheatley's welcome and the counters stay in view; the comments below scroll and follow new ones to the bottom, unless you have scrolled up to read.

![The Wheatley panel, with its intro banner and two requests listed with timestamped progress comments](screenshot.png)

## About the name

The mod is named Wheatley, after the character in the video game Portal 2.
Wheatley is a small, spherical personality core at Aperture Science who guides the player through the facility.
He is cheerful, eager to help and never stops talking, narrating everything he does as he goes. He is also famously not very bright.
This mod has the same job: a running commentary on what Claude is doing, hopefully with better judgement.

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
