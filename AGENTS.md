# AGENTS.md: Noteeng AI (repo: notingai) — voice notebook PWA

Instructions for AI coding agents (Claude Code, Codex, Cursor, Copilot and others) working in this repository. People can read it too.

## What this is
A quiet voice notebook: live dictation with spoken punctuation and lists, AI clean-up/summary/checklists (Gemini free tier), Ask My Notes search and read-aloud. Everything is stored on the device (IndexedDB).

## Stack
Plain HTML, CSS and ES modules, no build step. Installable PWA (`manifest.webmanifest`, `sw.js`).

## Run it
```bash
python3 -m http.server 8000   # browser speech: Chrome/Edge; other browsers fall back to Gemini/offline engines
```

## Deploy
Static files; meant for GitHub Pages from `main`.

## Layout
- `css/`: stylesheets
- `icons/`: app icons
- `js/`: JavaScript modules

## Project rules
- When you change any cached file, bump the cache version in `sw.js` or users keep the old version.
- The user's Gemini key stays in their browser storage. Never hard-code a key.
- The original transcript must always stay recoverable; AI edits save a version.

## Owner rules (same in every one of Pankaj's repos)

### Git identity: hard rule
- Author every commit as the owner only:
  ```bash
  git config user.name "Pankaj"
  git config user.email "pankqx@gmail.com"
  ```
- Never commit with `17rhytms@gmail.com` or any other email.
- No `Co-Authored-By` lines, no "Generated with ..." lines, no AI or tool names and no session links in commit messages, PR titles or PR descriptions.
- Small commits with plain messages that say what changed. Never push a broken build to `main`.

### Safety
- Never commit secrets: `.env` files, API keys, tokens, service-role keys, passwords. Keep `.env.example` (if any) up to date with the names only.
- Do not commit `node_modules/`, build output, caches or editor junk.
- Do not add a dependency without saying what it does and why it is needed.

### Working with Pankaj
- Pankaj rebuilds and extends these projects himself with his private build guides. When he asks how something works or asks for help with a step, explain it in plain English and give a hint first. Write the full solution only when he asks for it.
- Prefer readable code over clever code. Add a short comment where the reason is not obvious.
- Update the README when setup or behaviour changes.
