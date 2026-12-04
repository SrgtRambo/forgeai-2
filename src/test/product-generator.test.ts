import { describe, expect, it } from "vitest";
import { validProduct } from "../lib/product-generator.server";

// The product generator validates every AI draft before it reaches the
// Studio. These fixtures pin the minimum shape per kind — and the social
// calendar key the prompt actually asks for (`calendar`, not
// `contentCalendar`; the source draft validated the wrong key, so every
// social generation would have failed its own quality check).

const software = {
  title: "Job tracker",
  summary: "Track jobs from quote to invoice.",
  primaryUser: "Owner",
  entities: [
    {
      name: "Customer",
      labelField: "Name",
      fields: [
        { name: "Name", type: "text", required: true },
        { name: "Email", type: "email", required: true },
        { name: "Phone", type: "phone", required: false },
      ],
    },
    {
      name: "Job",
      labelField: "Title",
      fields: [
        { name: "Title", type: "text", required: true },
        { name: "Customer", type: "relation", entity: "Customer", required: true },
        {
          name: "Status",
          type: "select",
          options: ["Quoted", "Scheduled", "In progress", "Done"],
          required: true,
        },
        { name: "Quoted price", type: "currency", required: false },
        { name: "Due date", type: "date", required: false },
      ],
    },
  ],
  relationships: [{ from: "Job", field: "Customer", to: "Customer", kind: "belongsTo" }],
  workflows: [
    {
      name: "Job pipeline",
      description: "Move jobs from quote to done.",
      entity: "Job",
      statusField: "Status",
      stages: [
        { name: "Quoted", allowedNext: ["Scheduled"] },
        { name: "Scheduled", allowedNext: ["In progress"] },
        { name: "In progress", allowedNext: ["Done"] },
        { name: "Done", allowedNext: [] },
      ],
      actions: [
        {
          label: "Schedule all quoted jobs",
          type: "moveAll",
          entity: "Job",
          statusField: "Status",
          from: "Quoted",
          to: "Scheduled",
        },
      ],
      steps: ["Send the quote", "Book the visit", "Do the work", "Mark done and invoice"],
    },
    {
      name: "Follow up quotes",
      description: "Chase quotes that went quiet.",
      entity: "Job",
      statusField: "Status",
      stages: [
        { name: "Quoted", allowedNext: ["Scheduled"] },
        { name: "Scheduled", allowedNext: ["In progress"] },
        { name: "In progress", allowedNext: ["Done"] },
        { name: "Done", allowedNext: [] },
      ],
      actions: [
        {
          label: "Add a follow-up job",
          type: "create",
          entity: "Job",
          preset: { Status: "Quoted" },
        },
      ],
    },
  ],
  screens: [
    {
      name: "Overview",
      purpose: "Live counts and totals",
      components: ["Metric cards", "Pipeline summary"],
    },
    {
      name: "Jobs",
      purpose: "List and manage jobs",
      components: ["Search", "Filters", "Table", "Add/edit form"],
    },
    {
      name: "Customers",
      purpose: "List and manage customers",
      components: ["Search", "Table", "Add/edit form"],
    },
  ],
  dashboardMetrics: [
    {
      label: "Open jobs",
      entity: "Job",
      aggregation: "count",
      filter: { field: "Status", value: "Quoted" },
    },
    {
      label: "Quoted value",
      entity: "Job",
      field: "Quoted price",
      aggregation: "sum",
      format: "currency",
      filter: { field: "Status", value: "Quoted" },
    },
  ],
  sampleRecords: {
    Customer: [
      { Name: "Acme Plumbing", Email: "office@acme.example", Phone: "555-0100" },
      { Name: "Baker Homes", Email: "hello@baker.example", Phone: "555-0101" },
    ],
    Job: [
      {
        Title: "Fix tap",
        Customer: "Acme Plumbing",
        Status: "Quoted",
        "Quoted price": 120,
        "Due date": "2026-12-10",
      },
      {
        Title: "Fit boiler",
        Customer: "Baker Homes",
        Status: "Scheduled",
        "Quoted price": 850,
        "Due date": "2026-12-12",
      },
    ],
  },
  acceptanceCriteria: [
    "Create a job",
    "Edit a job",
    "Delete a job",
    "Search jobs",
    "Move a job through the pipeline",
  ],
};

const spreadsheet = {
  title: "Budget workbook",
  summary: "Monthly budget with a dashboard.",
  sheets: [
    {
      name: "Read Me",
      purpose: "How to use it",
      columns: [{ header: "Step" }, { header: "Detail" }],
      sampleRows: [{ Step: "Enter income" }],
      formulas: [],
    },
    {
      name: "Dashboard",
      purpose: "KPIs",
      columns: [{ header: "Metric" }, { header: "Value" }],
      sampleRows: [{ Metric: "Total" }],
      formulas: [{ cell: "B2", formula: "=SUM(Income!B2:B10)", explanation: "Total income" }],
    },
    {
      name: "Income",
      purpose: "Income rows",
      columns: [{ header: "Source" }, { header: "Amount" }],
      sampleRows: [{ Source: "Job 1", Amount: 100 }],
      formulas: [
        { cell: "B5", formula: "=SUM(B2:B4)", explanation: "Subtotal" },
        { cell: "B6", formula: "=B5*0.2", explanation: "Tax" },
      ],
    },
  ],
  validations: [{ sheet: "Income", range: "A2:A50", rule: "list:Cash,Bank,Card" }],
  dashboardMetrics: [
    { label: "Total income", formula: "=SUM(Income!B2:B10)", meaning: "All income" },
    { label: "Tax", formula: "=B6", meaning: "Tax due" },
    { label: "Net", formula: "=B5-B6", meaning: "After tax" },
  ],
  instructions: [
    "Open the Read Me sheet",
    "Enter income rows",
    "Check the dashboard",
    "Review the formulas",
    "Save a copy",
  ],
};

const social = {
  title: "Plumbing social kit",
  summary: "Two weeks of posts for a plumbing business.",
  audience: "Homeowners",
  positioning: "Friendly local plumber",
  voice: { tone: "Friendly", do: ["Be helpful"], avoid: ["Jargon"] },
  contentPillars: [
    { name: "Tips", purpose: "Helpful advice", example: "Stop a leak" },
    { name: "Jobs", purpose: "Show work", example: "Before and after" },
    { name: "Trust", purpose: "Reviews", example: "Customer quote" },
  ],
  profileCopy: {
    instagram: { bio: "Local plumber", CTA: "Book a visit" },
    facebook: { bio: "Local plumber", CTA: "Message us" },
    linkedin: { bio: "Plumbing business", CTA: "Connect" },
  },
  posts: Array.from({ length: 8 }, (_, i) => ({
    platform: "instagram",
    format: "post",
    objective: "Reach",
    hook: `Tip ${i + 1}`,
    caption: "Fix it fast",
    visualBrief: "Photo of tools",
    CTA: "Book",
    hashtags: ["plumbing"],
  })),
  calendar: Array.from({ length: 14 }, (_, i) => ({
    day: i + 1,
    platform: "instagram",
    pillar: "Tips",
    format: "post",
  })),
};

const dashboards = {
  title: "Team workspace",
  summary: "Projects, tasks and reporting for a small team.",
  audience: "Office and field team",
  workspaces: [{ name: "Operations", purpose: "Day-to-day work" }],
  projectTypes: [
    {
      name: "Install",
      lifecycleStages: ["Quoted", "Scheduled", "Done"],
      requiredFields: ["Customer", "Due date"],
    },
    {
      name: "Repair",
      lifecycleStages: ["Reported", "Assigned", "Done"],
      requiredFields: ["Customer", "Priority"],
    },
  ],
  taskFields: [
    { name: "Title", type: "text", purpose: "What to do", required: true },
    { name: "Owner", type: "person", purpose: "Who does it", required: true },
    { name: "Status", type: "status", purpose: "Where it is", required: true },
    { name: "Due date", type: "date", purpose: "When it is due", required: true },
    { name: "Priority", type: "choice", purpose: "How urgent", required: true },
    { name: "Project", type: "link", purpose: "Which job", required: true },
    { name: "Notes", type: "text", purpose: "Detail", required: false },
    { name: "Blocked by", type: "link", purpose: "Blocker", required: false },
  ],
  statuses: [
    { name: "Backlog", meaning: "Not started", allowedNext: ["In progress"] },
    { name: "In progress", meaning: "Being done", allowedNext: ["Blocked", "Review"] },
    { name: "Blocked", meaning: "Waiting", allowedNext: ["In progress"] },
    { name: "Review", meaning: "Check it", allowedNext: ["Done", "In progress"] },
    { name: "Done", meaning: "Finished", allowedNext: [] },
  ],
  roles: [
    { name: "Owner", permissions: ["Manage everything"] },
    { name: "Manager", permissions: ["Assign tasks", "View reports"] },
    { name: "Technician", permissions: ["Update own tasks"] },
  ],
  views: [
    { name: "Board", purpose: "By status", filters: ["Status"], visibleFields: ["Title", "Owner"] },
    { name: "My tasks", purpose: "Mine", filters: ["Owner"], visibleFields: ["Title", "Due date"] },
    {
      name: "Overdue",
      purpose: "Late work",
      filters: ["Due date"],
      visibleFields: ["Title", "Owner"],
    },
    {
      name: "By project",
      purpose: "Per job",
      filters: ["Project"],
      visibleFields: ["Title", "Status"],
    },
  ],
  workflows: [
    {
      trigger: "Task created",
      conditions: ["No owner"],
      actions: ["Notify manager"],
      humanApproval: false,
    },
    {
      trigger: "Task blocked",
      conditions: ["Blocked over 2 days"],
      actions: ["Escalate"],
      humanApproval: true,
    },
    {
      trigger: "Task done",
      conditions: ["Review passed"],
      actions: ["Close project"],
      humanApproval: false,
    },
  ],
  reports: [
    {
      name: "Open tasks",
      metric: "Count open",
      calculation: "Count status != Done",
      cadence: "Weekly",
    },
    { name: "Overdue", metric: "Count overdue", calculation: "Due date < today", cadence: "Daily" },
    {
      name: "Per person",
      metric: "Tasks by owner",
      calculation: "Group by owner",
      cadence: "Weekly",
    },
    {
      name: "Throughput",
      metric: "Done per week",
      calculation: "Count done by week",
      cadence: "Weekly",
    },
  ],
  dataModel: [
    { name: "Tasks", fields: ["Title", "Owner", "Status"] },
    { name: "Projects", fields: ["Name", "Type", "Stage"] },
    { name: "People", fields: ["Name", "Role"] },
  ],
  sampleData: Array.from({ length: 8 }, (_, i) => ({
    title: `Task ${i + 1}`,
    owner: "Sam",
    dueDate: "2026-12-10",
    priority: "Medium",
    status: "Backlog",
    project: "Install",
  })),
};

describe("validProduct", () => {
  it("accepts a complete software blueprint", () => {
    expect(validProduct("software", software)).toBe(true);
  });

  it("rejects a metric whose label names a status subset but carries no matching filter (R32)", () => {
    // "Quoted value" summing every job is a lie by omission: the label
    // promises the Quoted subset, so the filter must say so too.
    const thin = structuredClone(software);
    delete (thin.dashboardMetrics[1] as Record<string, unknown>).filter;
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects a metric whose label names a status subset but filters a different value (R32)", () => {
    const thin = structuredClone(software);
    (thin.dashboardMetrics[1] as Record<string, unknown>).filter = {
      field: "Status",
      value: "Done",
    };
    expect(validProduct("software", thin)).toBe(false);
  });

  it("accepts a full-scope label that uses no status word, without a filter (R32)", () => {
    const wide = structuredClone(software);
    (wide.dashboardMetrics[1] as Record<string, unknown>).label = "Total price across all jobs";
    delete (wide.dashboardMetrics[1] as Record<string, unknown>).filter;
    expect(validProduct("software", wide)).toBe(true);
  });

  it("rejects software with fewer than two entities", () => {
    expect(validProduct("software", { ...software, entities: software.entities.slice(0, 1) })).toBe(
      false,
    );
  });

  it("rejects software whose field has no usable type", () => {
    const thin = structuredClone(software);
    delete (thin.entities[1]!.fields[0]! as Record<string, unknown>).type;
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose select field has no options", () => {
    const thin = structuredClone(software);
    delete (thin.entities[1]!.fields[2]! as Record<string, unknown>).options;
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose relation points at an unknown entity", () => {
    const thin = structuredClone(software);
    (thin.entities[1]!.fields[1]! as Record<string, unknown>).entity = "Supplier";
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose screen has no components", () => {
    const thin = structuredClone(software);
    thin.screens[1]!.components = [];
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose workflow has no stages", () => {
    const thin = structuredClone(software);
    delete (thin.workflows[0]! as Record<string, unknown>).stages;
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose workflow transition names an unknown stage", () => {
    const thin = structuredClone(software);
    thin.workflows[0]!.stages[0]!.allowedNext = ["Archived"];
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose workflow stage does not cover a status option", () => {
    const thin = structuredClone(software);
    thin.workflows[0]!.stages = thin.workflows[0]!.stages.slice(0, 3);
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose sum metric names no numeric field", () => {
    const thin = structuredClone(software);
    delete (thin.dashboardMetrics[1] as Record<string, unknown>).field;
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose sample records miss an entity", () => {
    const thin = structuredClone(software);
    delete (thin.sampleRecords as Record<string, unknown>).Job;
    expect(validProduct("software", thin)).toBe(false);
  });

  it("rejects software whose sample record lacks the label field", () => {
    const thin = structuredClone(software);
    delete (thin.sampleRecords.Customer[0]! as Record<string, unknown>).Name;
    expect(validProduct("software", thin)).toBe(false);
  });

  it("accepts a spreadsheet with three sheets and three formulas", () => {
    expect(validProduct("spreadsheet", spreadsheet)).toBe(true);
  });

  it("rejects a spreadsheet with fewer than three formulas", () => {
    const thin = {
      ...spreadsheet,
      sheets: spreadsheet.sheets.map((s) => ({ ...s, formulas: [] })),
    };
    expect(validProduct("spreadsheet", thin)).toBe(false);
  });

  it("accepts a social kit whose calendar uses the prompted `calendar` key", () => {
    expect(validProduct("social", social)).toBe(true);
  });

  it("still accepts the older `contentCalendar` key so a good draft is never rejected", () => {
    const { calendar, ...rest } = social;
    expect(validProduct("social", { ...rest, contentCalendar: social.calendar })).toBe(true);
  });

  it("rejects a social kit with no calendar at all", () => {
    const { calendar, ...rest } = social;
    expect(validProduct("social", rest)).toBe(false);
  });

  it("rejects a social kit with fewer than eight posts", () => {
    expect(validProduct("social", { ...social, posts: social.posts.slice(0, 7) })).toBe(false);
  });

  it("accepts a complete work-management workspace", () => {
    expect(validProduct("dashboards", dashboards)).toBe(true);
  });

  it("rejects a workspace with fewer than five statuses", () => {
    expect(
      validProduct("dashboards", { ...dashboards, statuses: dashboards.statuses.slice(0, 4) }),
    ).toBe(false);
  });

  it("rejects a workspace with fewer than eight sample records", () => {
    expect(
      validProduct("dashboards", { ...dashboards, sampleData: dashboards.sampleData.slice(0, 7) }),
    ).toBe(false);
  });
});
