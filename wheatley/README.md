# Wheatley

A side panel for Claude Code that shows only the progress comments Claude writes while it works, as a bulleted list with timestamps.
Tool calls, thinking, code blocks, diffs and other output are filtered out, and each new request appears as a heading.

- The latest request is drawn bright; older ones turn grey once a new one arrives, with how long each took.
- The time is shown once per step, and the final answer of a request is marked with a green ✓.
- Markdown marks are stripped, and `inline code` is shown in colour.
- When a request is done and it has been quiet for 5 minutes, Wheatley writes a short recap of where things stand, in its own yellow box.
- After 15 quiet minutes Wheatley pipes up in the panel to remind you he is still there.
- A yellow box at the top counts the requests you have written (dialogs), how long the session has run and how full the context window is (green, yellow from 50 %, red from 80 %).
- At the start of a session a Repo box shows the project's latest push, commit, merged pull or merge request and release, with how long ago each was. It works with GitHub (through `gh`) and GitLab (through `glab`, also self-hosted). Wheatley finds the repository from the folder's git remote, or from the `repository` or `homepage` link in `.claude-plugin/plugin.json` or `package.json` when the folder is not a checkout. When the session works in a subfolder, the commit shown is the latest one that touched that folder. For a GitLab group's wiki it shows the latest wiki edit and the group's latest merge. The box scrolls with the log, and a new one appears after each git command that changes something (commit, push, pull, merge, rebase, tag and the like, or a `glab`/`gh` merge request, pull request or release), inside the request that ran it. `/wheatley` fetches it again.
- Wheatley's welcome and the counters stay in view; the comments and Repo boxes below scroll and follow new ones to the bottom, unless you have scrolled up to read.

![The Wheatley panel, with its intro banner and two requests listed with timestamped progress comments](screenshot.png)

## About the name

The mod is named Wheatley, after the character in the video game Portal 2.
Wheatley is a small, spherical personality core at Aperture Science who guides the player through the facility.
He is cheerful, eager to help and never stops talking, narrating everything he does as he goes. He is also famously not very bright.
This mod has the same job: a running commentary on what Claude is doing, hopefully with better judgement.

## Usage

- The panel opens automatically when a session starts (in a wide enough terminal window).
- `/wheatley` opens the panel manually and refreshes the Repo box.
- The Repo box needs `gh` or `glab` installed and logged in (`gh auth login`, `glab auth login`).

Requires Claude Code 2.1.287 or later.

## From Team GLaDOS

Wheatley is made and maintained by Team GLaDOS. Questions, ideas and bug reports are welcome: get in touch with Gaute Holmin.
