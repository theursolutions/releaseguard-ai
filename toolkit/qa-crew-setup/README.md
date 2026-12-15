# QA Crew: start here

QA Crew helps you test web apps without writing code:

- **Test cases from PRDs.** Group the PRDs of a feature, fetch them straight from Confluence or Jira, and get deep test cases from every QA angle.
- **PRD checks.** A readiness score out of 100, with the questions to ask the PM.
- **Test runs in real browsers.** Write test cases in plain English and watch them run, then read the report.

It runs on your own computer and uses **your company Claude account**. You don't need another AI key, a code editor or a server.

## 1. Install (once, about 10 minutes)

### Windows

1. Open [QA-Crew-Setup.cmd](QA-Crew-Setup.cmd) and click the **Download raw file** button (the arrow pointing down, top right of the file).
2. Double-click the downloaded **QA-Crew-Setup.cmd**.
   - If Windows says *"Windows protected your PC"*, click **More info**, then **Run anyway**.
   - If it asks *"Do you want to run this file?"*, click **Run**.
3. A black window shows the progress. Wait until it says **Done**, then press any key to close it.

You now have a **QA Crew** icon on your desktop and in the Start menu.

### Mac

1. Open **Terminal**: press **Command + Space**, type `Terminal`, then press **Return**.
2. Copy this whole line, paste it into Terminal and press **Return**:

   ```
   curl -fsSL https://raw.githubusercontent.com/theursolutions/releaseguard-ai/main/toolkit/qa-crew-setup/setup.sh | bash
   ```

3. Wait until it says **Done**, then close Terminal.

You now have a **QA Crew** app on your Desktop and in the Applications folder in your home folder. You can also find it by pressing **Command + Space** and typing `QA Crew`.

## 2. First start

1. Open **QA Crew** from its icon. The QA page opens in your browser at `http://localhost:4317/qa`. Bookmark it if you like; it works whenever QA Crew is running.
2. At the top right, click **Sign in with Claude**. A Claude page opens: sign in with your **company** Claude account and click **Authorize**. Then go back to the QA page; it notices by itself.
   - If Claude shows a code instead, copy it, open **Claude shows a code to paste?** on the QA page, paste it and click **Send code**.
3. **To fetch PRDs from Confluence and Jira:** in claude.ai, open **Settings → Connectors** and check that **Atlassian** is connected. If it isn't, connect it and sign in with your Atlassian account. QA Crew only ever **reads** Jira and Confluence.

## 3. Everyday use

| You want to… | On the QA page |
|---|---|
| Test an app | **Add app**, add a **test account**, paste test cases (one per line, in plain English), then **Run test cycle**. |
| Group PRDs and write test cases | **Features & PRDs** → add a feature → **Add a PRD**. Paste a Confluence link or a Jira key (like `ZP-1234`) and click **Fetch**, or paste the text. Tick the PRDs, then **Write test cases**, review them and **Add cases**. |
| Check whether a PRD is ready | In a feature, click **Check readiness** next to a PRD. Click the score to see the questions for the PM, then **Copy for the PM**. Nothing is posted anywhere. |
| Get the latest version | **Check for updates** at the top right. Or run the setup file again. Your apps, test cases, test accounts and reports stay. |

## If something goes wrong

| What you see | What to do |
|---|---|
| The page doesn't open | Open **QA Crew** from its icon again. If it still fails, restart the computer and try once more. |
| "Sign in with Claude first" | Click **Sign in with Claude** at the top right. |
| "Atlassian is not connected to your Claude account" | In claude.ai, go to **Settings → Connectors** and connect Atlassian. |
| "Claude Code missing" (top right) | Run the setup again (step 1). |
| Anything else | Send the files in the `logs` folder to whoever set up QA Crew. On Windows they are in `%LOCALAPPDATA%\QA-Crew\logs`; on a Mac, in `~/.qa-crew/logs`. |

## Privacy

- Everything runs on your computer. The QA page is only reachable from your computer.
- Test account passwords stay on your computer and are never sent to Claude.
- Claude sees only the PRDs you give it, plus the pages it tests for you.

## Uninstall

**Windows.** Delete the QA Crew icons, then delete these two folders:
- `%LOCALAPPDATA%\QA-Crew`
- `%USERPROFILE%\.devcrew`: this one holds your apps, test cases and reports.

**Mac.** Delete **QA Crew** from your Applications folder and from the Desktop, then delete these two folders:
- `~/.qa-crew`
- `~/.devcrew`: this one holds your apps, test cases and reports.

---

For whoever maintains QA Crew: `setup.ps1` (Windows) and `setup.sh` (macOS) install a private Node.js (with its checksum checked against nodejs.org) and Claude Code (using Anthropic's official installer), then run `setup.js`. `setup.js` downloads `toolkit/` from this repository's `main` branch, installs the `qa-crew` plugin and the Chromium test browser, and creates the icon. `launch.js` is what the icon runs.

QA Crew uses only each QA's own Claude seat: no API keys, and nothing shared. Fetching from Confluence and Jira uses the QA's own claude.ai Atlassian connector, limited to read-only tools.

To try it from a local folder, without GitHub: `QA_CREW_HOME=<folder> QA_CREW_SOURCE=<path to toolkit>`, then run `setup.ps1` or `setup.sh`.
