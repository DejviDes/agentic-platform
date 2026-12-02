# Changelog

Every release has its own version (a `vX.Y.Z` tag in the repository). Update with `npm run update`, which downloads only the changes and shows you what is new. Y goes up with new features, Z with fixes.

## 0.4.0 (2026-12-02)

- The README has a short video showing Agentic Platform in action.
- Agents can show quick reply buttons under their message when they wait for you to do something outside the chat; one click sends the answer.
- Waiting cards (approvals, questions, hiring) survive a server restart, and Settings has a Restart server button.
- The model list comes from your Claude Code installation, so new models appear without an update.
- Agentic Notch can show a small house in the corner of the screen instead of the notch, or both.
- Demo mode shows the Workroom chat and teams the way they work in real use.

## 0.3.4 (2026-11-30)

- New screenshots and animations in the README showing the current look.
- The Dispatch floor shows its English name in the Workroom and in lists (it was shown in Slovak).
- The "WAITING" badge in Task status is no longer cut off.

## 0.3.3 (2026-11-30)

- The automatic checks of Agentic Notch pass on Windows too (the test no longer expects Unix file permissions there).

## 0.3.2 (2026-11-30)

- The automatic checks of Agentic Notch pass on Linux and macOS (0.3.1 had the same features, only its test failed there).

## 0.3.1 (2026-11-30)

- **Agentic Notch (macOS):** a small native app in the menu bar and in a strip around the notch. When the city is not on screen, it shows what waits for you and which agents are working, and lets you approve agent cards (tools, plans, server restart, questions, notes, new employees, delegation) or send a short reply.
- **Touch ID:** every approval from the notch is signed by a key in the Mac's Secure Enclave and unlocked with Touch ID or your Mac password; the unlock ends when the Mac locks or after 30 minutes without use.
- **Pairing:** Settings › Mac › Agentic Notch shows a one-time code and the list of paired apps, where you can remove them. **Open in the City** from the notch brings the city to the front at that conversation.
- The app follows the city language (English or Slovak). Build and pairing steps: [docs/NOTCH.md](docs/NOTCH.md). On Linux and Windows nothing changes, the Mac settings stay hidden.

## 0.3.0 (2026-11-30)

- **Dark mode:** choose System, Light or Dark in Settings › Appearance. The panels and the 3D city switch together.
- **Workflow runs on the floor:** when an agent runs a multi-agent workflow, the team panel shows a card with phases, progress, time and summary, and the workflow agents appear next to the team.
- **Workflows in the Workroom:** running workflows have their own row with a detail view (phases, agents, how much of the 5-hour usage window the run used and an estimate of the rest), plus a 30-day history you can replay at 1×, 2×, 5× or 10×. A stopped run is marked as stalled after 10 minutes without progress.
- **Calmer look:** neutral grey instead of warm tones, the Figtree font, slightly larger text and a roomier chat. Status is shown by a small dot (orange = running, green = fine) instead of coloured text.

## 0.2.6 (2026-11-28)

- Windows: the agent guards also recognize Windows paths in terminal commands, so agents cannot write into the app data, start or stop the server, or read City secrets there either.

## 0.2.5 (2026-11-28)

- Windows: the agent guards also recognize Windows paths (C:\…) in file searches, so City secrets stay protected there too.
- The automatic checks pass on Windows (tests no longer expect Unix file permissions).

## 0.2.4 (2026-11-28)

- Automatic checks on Linux, Windows and macOS for every release, with a status badge in the README.
- The unit tests also run outside macOS (Mac sleep is checked as switched off there).

## 0.2.3 (2026-11-28)

Smoother setup: the setup check finds Obsidian vaults by folder, no duplicate candidates, fixed links and port hint.

- **Notes are found more reliably:** `node setup/verify.mjs` also looks for folders with a `.obsidian` subfolder in common places (home, Documents, Notes, Obsidian, iCloud, your project folders). If it finds none, the setup asks you for the path.
- **No duplicate building candidates:** `~/Projects` and `~/projects` on a case-insensitive disk are listed once, with the name as it is on disk. Counts read "1 folder", not "1 folders".
- **Clearer setup guide:** type "set up the platform" ("set up my city" works too); after `PORT=5050 npm start` the guide sends you to that port; `npm run check` is described as needing a running server and Chromium.
- **Fixed links** to the changelog from the Slovak README and the contribution and security guides. The Control center floor is named in your language.
- **Also new:** the conversation shows its team, and the strip of running employees above the field can be collapsed.

## 0.2.2 (2026-11-27)

Tidier repository: server modules moved to server/, the README shows up right away.

- **A short top-level folder:** on GitHub the README now appears right below a few files. The server modules live in `server/`, the start script in `scripts/`, the sample settings in `setup/world.example.json`, the Slovak README in `docs/`, and the contribution and security guides in `.github/`.
- **Nothing changes for your city:** `npm start`, `node server.js` and your `world.json` and `data/` stay where they were.
- **The launchd service is updated for you:** on macOS `npm run update` points the service to the new `scripts/start.sh` and reloads it (a backup of the service file is kept next to it).

## 0.2.1 (2026-11-27)

Better screenshots and a Workroom demo in the README.

- **Sharper pictures in the README:** screenshots in double resolution (sharp on Retina screens) and smooth animations instead of the old GIF: entering a floor with an approval card, and the Workroom.
- **The Workroom in demo mode:** without a server the Workroom now shows the sample conversations of the demo city (waiting for you, running, done today). Approve a step right in the list or open a team's conversation, nothing is sent anywhere.
- **Control center in the English demo:** the sample Control center floor no longer shows its Slovak name.
- **A new section about the Workroom** in the README and pictures in the usage guide.
- **Translation check:** the built-in check now stops when a text is missing in English or Slovak.

## 0.2.0 (2026-11-27)

The first public release, now called **Agentic Platform**.

- **English first, Slovak included:** the interface, the instructions for agents and all messages are in English. Switch to Slovak in Settings › Appearance › Language.
- **English code:** files, functions, API paths and the settings file are in English. Your settings file `svet.json` becomes `world.json` and the files in `data/` are converted on the first start, with a backup.
- **All platforms:** macOS is tested and ready. On Linux and Windows the server runs and Mac-only features (Touch ID lock, system notifications, sleep control, the launchd service) switch off; the setup guide helps your AI set up a systemd service or Windows Task Scheduler.
- **Start a task in a new session:** a lead can propose a bigger task as a card with an editable brief; one click starts it in a new conversation on the same floor while you keep talking in the current one.
- **Scribe and Chronicler:** after a turn with a decision or a commit, Scribe proposes a note for your notes on a card you accept or skip (at most 40 a day). Chronicler runs at night, compares the day with your notes, fixes what is clear and asks you about the rest.
- **Brain activity:** when agents read or write notes in your Brain (notes folder), the Brain shows it live, with today's activity and orphaned notes you can ask an agent to link.
- **Questions with options:** when an agent asks you to choose, a card with options and your own answer appears in the chat.
- **Conversation titles** follow the topic; a title you set yourself stays.
- **Mac sleep modes (macOS):** normal, while agents work, or never, with battery and overheating guards.
- **License:** source-available [Agentic Platform License](LICENSE). Free to use and modify for yourself; see the README for a summary.
- **One-command update:** `npm run update` downloads only the changes since your version, shows the news, runs `npm install` (only when needed) and restarts the service. If the new version fails the self-test, it rolls back. `npm run update -- --verify` only tells you what is new.
- **Saving level in Settings (Usage):** high, medium or low. It controls how much of the 5-hour limit one message may use, the context threshold, the cap for scheduled tasks and the highest model offered for delegation. Above 80 % of the 5 h limit, high switches on by itself.
- **Delegation at the high saving level** offers at most Sonnet and medium effort (you can change it on the card). A scheduled task that exceeds its cap stops.

## 0.1.0-alfa

- First private test release (as „Mesto agentov“): the Core edition (a city with agent teams, the Layers and Classic scenes, a setup guide for the AI).
