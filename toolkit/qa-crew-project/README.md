# QA Crew as a Claude Project (nothing to install)

QA Crew can run as a Claude Project, used in the browser on claude.ai with each QA's own company Claude seat. Nothing is downloaded or installed, so antivirus and "unverified file" warnings don't come into it.

QAs can:
- **Check a PRD:** a readiness score out of 100 and questions for the PM.
- **Write test cases:** deep test cases for a feature from one or more PRDs, from every angle a professional QA would test.
- **Export:** a spreadsheet of the test cases.

PRDs come from Confluence or Jira, through the QA's own Atlassian connector, or from an attached PDF or Word file, or from pasted text.

What it doesn't do (only the installed QA Crew does these): run automated browser tests, or keep test cases and results on a QA page. QAs run the cases by hand and track them in the exported spreadsheet.

It never writes to Jira or Confluence; it only reads them.

## Set it up once (about 5 minutes)

One person, for example the QA lead, does this.

1. Go to **claude.ai** and click **Projects**, then **Create project**.
   - Name: **QA Crew**
   - Description: *Check PRDs and write test cases from Confluence, Jira or a file.*
2. On the project page, open **Instructions** (or **Set project instructions**). Paste the full text of [project-instructions.md](project-instructions.md) and save.
   - On GitHub, open the file and use the **Copy raw file** button, so nothing is missed.
3. Click **Share** on the project page and share it with your organization (or with the QAs by name), with **Can use** access. QAs can use it but not change the instructions.
4. Check with your Claude admin that:
   - **Code execution and file creation** is turned on (Settings → Capabilities, or the admin settings). Claude needs it to create the Excel file. Without it, QAs get the cases as CSV text to copy instead.
   - The **Atlassian** connector is allowed for the organization. Each QA then connects it once with their own Atlassian login (Settings → Connectors).
5. Send the QAs [QA-GUIDE.md](QA-GUIDE.md).

Each QA's chats stay private to them unless they share a chat themselves.

## Changing the instructions later

Edit [project-instructions.md](project-instructions.md) here, then paste the new text into the project's instructions. Everyone using the project gets the change in their next message.

The rules match the installed QA Crew (the `prd-analyst` scoring and the deep test-case perspectives in `plugin/qa/lib/features.js`). If you change one, change the other too.
