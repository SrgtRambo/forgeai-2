# Forge AI product generators

The Studio has six product categories: Website Builder, Custom Software & Applications, Spreadsheet Builder, Social Media Studio, Workflow Automation, and Work Management Systems.

## New product generators

- **Custom Software & Applications** generates a working single-file app, not just a blueprint: every entity gets a searchable, filterable, sortable list with full add/edit/delete, every screen is a real navigable view, workflows run as status pipelines with allowed transitions plus move-all and create actions, the Overview screen shows live metrics computed from the actual data, and records persist in that browser's `localStorage` with a reset-to-sample-data action. The Studio preview shows the same file the download contains. It is not a hosted multi-user app and has no secure authentication, cloud database, backups, or access-control layer.
- **Spreadsheet Builder** generates a structured workbook and exports an `.xlsx` file with multiple worksheets, column headers, sample rows, frozen header rows, filters, formulas, and supported list validations. Review every formula and assumption before relying on it. Unsupported or unsafe formula content is omitted.
- **Social Media Studio** generates positioning, voice guidance, profile copy, content pillars, post drafts, and a two-week content calendar. It exports a Markdown starter kit. It does not publish posts or provide live trend/analytics data.
- **Work Management Systems** generates a team-workspace specification (projects, task fields, statuses, roles, views, workflows, reports, sample records) and a downloadable interactive HTML task-board starter: create tasks, change status, search, filter by priority, with data kept in that browser's localStorage. Metrics are blank by design until a real data source is connected. No live collaboration, authentication, or integration is included.

## AI and cost notes

Product generation uses the AI model configured for this Forge AI deployment and shares the existing per-user/hour and daily generation caps. It does not add a new AI provider, paid extension, subscription, or external integration. The model gateway/provider may still have usage limits or charges according to the Foundable plan and provider configuration; the code cannot guarantee that AI inference is free forever.

## Free software dependencies

No new package dependency was added. The spreadsheet exporter uses the repository's existing JSZip dependency to write the Office Open XML workbook structure. The other export formats use browser APIs already available in modern browsers.

## Saving

Product drafts are saved in the existing owner-scoped `forge_projects` table using the existing `category` column. No new database migration is required for these four category values.
