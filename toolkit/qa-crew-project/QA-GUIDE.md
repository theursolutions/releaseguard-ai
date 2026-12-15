# QA Crew: how to use it

QA Crew lives on claude.ai. You don't need to install anything: use your normal company Claude account in your browser.

## The first time only

1. Go to **claude.ai** and sign in with your company account.
2. Open **Settings → Connectors** and make sure **Atlassian** says *Connected*. If it doesn't, click **Connect** and sign in with your Jira/Confluence account.
3. Click **Projects** in the left menu and open **QA Crew**. If you don't see it, ask your QA lead to share it with you.

## Every time

1. Open the **QA Crew** project and start a new chat **inside the project**. A chat started outside it doesn't know the QA rules.
2. Under the message box, click the **+** (or tools) button and check that **Atlassian** is turned on.
3. Tell it what you want. Use one chat per feature.

## What to type

**Check a PRD before testing starts**
> Check this PRD: https://yourcompany.atlassian.net/wiki/spaces/…/pages/123456

You get a score out of 100 (70 or more means ready), the questions to send the PM, and a **Copy for the PM** block you can paste into an email or Jira.

**Write test cases**
> Write test cases from ZP-123

> Write test cases for the Leads feature from these PRDs: <link 1> <link 2>

> Add this PRD too: <link 3>

You get the test cases grouped by flow, each with steps and the expected result. If there are many, type **continue** to get the rest.

**Change the test cases**
> Add more negative cases for the login flow

> Remove TC-014

> The PM says Admins can also delete reminders. Update the cases.

**Get a spreadsheet**
> Export as Excel

Download the file from the chat. It has a **Status** column where you mark Pass, Fail or Blocked as you test.

**No link? Use a file**

Attach the PRD (PDF or Word) with the paperclip, or paste its text, then write *Check this PRD* or *Write test cases*.

## Good to know

- Cases marked **Inferred** aren't written in the PRD. They're things a professional QA would test anyway, such as security, boundaries and mobile. They tell you what to check, not what the answer must be.
- **Missing** means the PRD doesn't say. Ask the PM.
- **Needs: Data** means the case needs certain records to exist first. **Needs: Manual check** means it needs something like an email, OTP or second device.
- QA Crew only *reads* Jira and Confluence. It never changes, comments on or creates anything there.
- Never type passwords into the chat. Test cases refer to accounts by role, for example "a test account with the Admin role".

## If something goes wrong

| What you see | What to do |
|---|---|
| "I can't reach Jira and Confluence" | Turn on **Atlassian** under the **+** button. If it isn't there, connect it in **Settings → Connectors**. |
| It can't open a page you can open | Check that you're signed in to Atlassian with the account that can see that page, or attach the PRD as a file. |
| No Excel file, only text | Copy the text into a file ending in `.csv` and open it in Excel. Your admin can turn on file creation. |
| The answer stops in the middle | Type **continue**. |
| It doesn't follow the QA format | Make sure you started the chat inside the **QA Crew** project. |
