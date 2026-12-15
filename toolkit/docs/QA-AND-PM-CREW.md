# QA crew and PM crew: 10 minutes

Two small plugins for people who don't write code. Each is built from devcrew's own files, so it gets the same fixes, but it holds only what that role needs.

| Plugin | For | What you get |
|---|---|---|
| **qa-crew** | QA engineers | The QA page (test cases in plain English, test cycles in real browsers, reports with root causes), PRD checks, test cases written from a PRD |
| **pm-crew** | PMs and BAs | PRD checks: a 0–100 readiness score, missing flows, unclear rules, contradictions and questions for the PM |

Neither has the developer commands (`/fix`, `/feature`, `/task`, …), the team coding rules or the 3D office. Both keep the safety hooks (no reading or editing secrets, no destructive commands) and the Jira and Confluence connection.

## 1. Before you start (once per computer)

1. Install **Node.js** and **Git**.
2. Install Claude Code: `npm install -g @anthropic-ai/claude-code`
3. Run `claude`, type `/login` and sign in with **your own company seat**. Never share a login.
4. Get the toolkit: `git clone <toolkit-repo-url> ai-dev-toolkit`, or download the zip from the ReleaseGuard portal (**Toolkit** page) and unzip it as `ai-dev-toolkit`.

## 2. Install your plugin into an empty folder

You need no project and no source code. Create a folder first, then:

```bash
# QA engineers
node ai-dev-toolkit/install.js C:\qa-workspace --plugin qa-crew

# PMs and BAs
node ai-dev-toolkit/install.js C:\prd-workspace --plugin pm-crew
```

Add `--dry-run` to see what it would do first. To remove it later, run the same command with `--uninstall`.

## 3. Connect Jira and Confluence

Open the folder in Claude Code (`cd C:\qa-workspace` then `claude`, or open the folder in VS Code). If asked, approve the `atlassian` server, then type `/mcp`, pick **atlassian** and sign in in the browser. Claude only sees what your own Jira account can see.

## 4. Daily use

**QA engineers (qa-crew)**

| When | Type | What happens |
|---|---|---|
| Testing | `/qa-crew:qa` | Starts the QA page. Open **http://localhost:4317/qa**, add the app and a test account, paste test cases (one per line, in plain English) and click **Run test cycle**. Turn on **Show browsers** to watch real browser windows. |
| A new PRD arrives | `/qa-crew:qa-from-prd <app-id> <Confluence link or file>` | Writes draft test cases from the PRD. Review them on the QA page and keep the ones you want. **Write them from a PRD** on the QA page does the same. |
| Before a sprint | `/qa-crew:prd-check <Confluence link, page ID or JIRA-KEY>` | Readiness score and questions for the PM |

**PMs and BAs (pm-crew)**

| When | Type | What happens |
|---|---|---|
| Before a PRD goes to the sprint | `/pm-crew:prd-check <Confluence link, page ID or JIRA-KEY>` | Readiness score out of 100 (70 or more is ready), the top blocking questions, missing flows and contradictions. It offers to post the questions as a comment; it never edits the PRD. |

## Updates

`git pull` in `ai-dev-toolkit`, then run your install command again. It rebuilds the plugin from the latest devcrew files and updates it.

## Developers

Developers keep **devcrew** (`node ai-dev-toolkit/install.js <project>`). To run QA's test cases on their own app they link the project once with `/devcrew:qa-link <app-id>`; see [ONBOARDING.md](ONBOARDING.md).
