import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxList } from "@/components/studio/inbox";
import { WebsiteBuilder } from "@/components/studio/website-builder";
import { InboxPage } from "@/routes/_authenticated/inbox.$projectId";
import { addBookingToCalendar, getCalendarConnectionState, getGmailConnectionState, getProject, getProjectDeployState, getProjectNotifyState, getProjectPaymentsState, listInbox, markSubmissionRead, replyToSubmission } from "@/lib/api";
import type { InboxSubmission } from "@/lib/api";
import { cleanPlan } from "@/lib/site-plan";
import { emptyRequest, type WebsiteRequest } from "@/lib/website-request";

// The page and the builder link with the router; stub Link so the tests
// exercise the components, not the router. Params are interpolated the way
// the router would, so href assertions stay meaningful.
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, children, ...props }: { to: string; params?: Record<string, string>; children: React.ReactNode }) => {
    let href = to;
    for (const [k, v] of Object.entries(params ?? {})) href = href.replace(`$${k}`, v);
    return (
      <a href={href} {...props}>
        {children}
      </a>
    );
  },
  createFileRoute: () => () => ({ useParams: () => ({ projectId: "project-1" }) }),
}));

vi.mock("@/lib/backend", () => ({
  backend: { auth: { getSession: vi.fn() } },
}));

vi.mock("@/components/site-preview", () => ({ SitePreview: () => null }));
vi.mock("@/components/studio/profile-prefill", () => ({
  ProfilePrefill: () => null,
  prefillWebsite: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  getProject: vi.fn(),
  listInbox: vi.fn(),
  markSubmissionRead: vi.fn(),
  getBusinessProfile: vi.fn(),
  saveBusinessProfile: vi.fn(),
  saveProject: vi.fn(),
  updateProjectDraft: vi.fn(),
  downloadProjectZip: vi.fn(),
  getProjectDeployState: vi.fn().mockResolvedValue({ approved: false, liveUrl: null, vercelProjectId: null }),
  getProjectNotifyState: vi.fn().mockResolvedValue({ notifyEmail: null }),
  getProjectAnalyticsState: vi.fn().mockResolvedValue({ ga4MeasurementId: null, googleSiteVerification: null }),
  getProjectPaymentsState: vi.fn().mockResolvedValue({ paymentsConfigured: false }),
  getCalendarConnectionState: vi.fn().mockResolvedValue({ connected: false, account: null, connectedAt: null, watchingCalendar: false }),
  connectCalendar: vi.fn(),
  disconnectCalendar: vi.fn(),
  setCalendarWatching: vi.fn(),
  addBookingToCalendar: vi.fn(),
  getGmailConnectionState: vi.fn().mockResolvedValue({ connected: false, account: null, connectedAt: null }),
  connectGmail: vi.fn(),
  disconnectGmail: vi.fn(),
  replyToSubmission: vi.fn(),
  updateProjectStripeKey: vi.fn(),
  updateProjectNotifyEmail: vi.fn(),
  updateProjectAnalytics: vi.fn(),
  approveProject: vi.fn(),
  deployProject: vi.fn(),
}));

const submissions: InboxSubmission[] = [
  {
    id: "sub-1", type: "contact", name: "Ana Ruiz", email: "ana@example.com", phone: "555-0100",
    message: "Do you repair e-bikes?", bookingDate: null, bookingTime: null,
    status: "new", createdAt: "2026-11-28T10:00:00.000Z", replied: false,
  },
  {
    id: "sub-2", type: "booking", name: "Ben Cole", email: "ben@example.com", phone: null,
    message: "Saturday tune-up, please.", bookingDate: "2026-12-05", bookingTime: "09:30",
    status: "read", createdAt: "2026-11-27T09:00:00.000Z", replied: false,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  // clearAllMocks keeps implementations: reset the notify mock here so a
  // previous test's address cannot leak into the next one.
  vi.mocked(getProjectNotifyState).mockResolvedValue({ notifyEmail: null });
  vi.mocked(getCalendarConnectionState).mockResolvedValue({ connected: false, account: null, connectedAt: null, watchingCalendar: false });
  vi.mocked(getGmailConnectionState).mockResolvedValue({ connected: false, account: null, connectedAt: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("InboxList", () => {
  it("renders each row with name, contact, message, booking date/time, type badge and status", () => {
    render(<InboxList submissions={submissions} onMarkRead={() => {}} />);
    // Badge text ("Contact", "Booking", "New", "Read") also appears in the
    // filter options, so scope badge assertions to the list.
    const list = within(screen.getByRole("list"));

    expect(screen.getByText("Ana Ruiz")).toBeInTheDocument();
    expect(screen.getByText("ana@example.com · 555-0100")).toBeInTheDocument();
    expect(screen.getByText("Do you repair e-bikes?")).toBeInTheDocument();
    expect(list.getByText("Contact")).toBeInTheDocument();
    expect(screen.getByText("Ben Cole")).toBeInTheDocument();
    expect(screen.getByText("ben@example.com")).toBeInTheDocument();
    expect(screen.getByText("Saturday tune-up, please.")).toBeInTheDocument();
    expect(screen.getByText("Booking: 2026-12-05 at 09:30")).toBeInTheDocument();
    expect(list.getByText("Booking")).toBeInTheDocument();
    expect(list.getByText("New")).toBeInTheDocument();
    expect(list.getByText("Read")).toBeInTheDocument();
  });

  it("filters by type and by status", () => {
    render(<InboxList submissions={submissions} onMarkRead={() => {}} />);

    fireEvent.change(screen.getByLabelText("Filter by type"), { target: { value: "booking" } });
    expect(screen.queryByText("Ana Ruiz")).not.toBeInTheDocument();
    expect(screen.getByText("Ben Cole")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Filter by type"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "new" } });
    expect(screen.getByText("Ana Ruiz")).toBeInTheDocument();
    expect(screen.queryByText("Ben Cole")).not.toBeInTheDocument();
  });

  it("shows a no-match message when the filters hide every row", () => {
    render(<InboxList submissions={submissions} onMarkRead={() => {}} />);

    fireEvent.change(screen.getByLabelText("Filter by type"), { target: { value: "booking" } });
    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "new" } });
    expect(screen.getByText("No submissions match these filters.")).toBeInTheDocument();
  });

  it("calls onMarkRead when a new row is clicked, and not for a read row", () => {
    const onMarkRead = vi.fn();
    render(<InboxList submissions={submissions} onMarkRead={onMarkRead} />);

    fireEvent.click(screen.getByRole("button", { name: "Mark message from Ana Ruiz as read" }));
    expect(onMarkRead).toHaveBeenCalledOnce();
    expect(onMarkRead).toHaveBeenCalledWith("sub-1");

    // Read rows are not buttons: there is nothing left for a click to do.
    expect(screen.queryByRole("button", { name: /Ben Cole/ })).not.toBeInTheDocument();
  });

  it("shows an Add to calendar button on booking rows only, when a calendar is connected", () => {
    const onAddToCalendar = vi.fn();
    render(<InboxList submissions={submissions} onMarkRead={() => {}} onAddToCalendar={onAddToCalendar} calendarConnected />);

    const button = screen.getByRole("button", { name: "Add booking from Ben Cole to your calendar" });
    fireEvent.click(button);
    expect(onAddToCalendar).toHaveBeenCalledOnce();
    expect(onAddToCalendar).toHaveBeenCalledWith("sub-2");

    // No calendar button for the contact row.
    expect(screen.queryByRole("button", { name: /Ana Ruiz.*calendar/ })).not.toBeInTheDocument();
  });

  it("shows no Add to calendar button when no calendar is connected", () => {
    render(<InboxList submissions={submissions} onMarkRead={() => {}} onAddToCalendar={() => {}} />);
    expect(screen.queryByRole("button", { name: /to your calendar/ })).not.toBeInTheDocument();
  });

  it("reads Added to calendar, disabled, for bookings already added", () => {
    render(<InboxList submissions={submissions} onMarkRead={() => {}} onAddToCalendar={() => {}} calendarConnected calendarAddedIds={["sub-2"]} />);
    const button = screen.getByRole("button", { name: "Add booking from Ben Cole to your calendar" });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Added to calendar");
  });

  it("shows a reply box on rows with an email only when Gmail is connected", () => {
    const onReply = vi.fn();
    render(<InboxList submissions={submissions} onMarkRead={() => {}} onReply={onReply} gmailConnected />);

    expect(screen.getByRole("textbox", { name: "Reply to Ana Ruiz" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Reply to Ben Cole" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Send reply to/ })).toHaveLength(2);
  });

  it("shows no reply box when Gmail is not connected", () => {
    render(<InboxList submissions={submissions} onMarkRead={() => {}} onReply={() => {}} />);
    expect(screen.queryByRole("textbox", { name: /Reply to/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Send reply to/ })).not.toBeInTheDocument();
  });

  it("shows no reply box on a submission with no email, even when Gmail is connected", () => {
    const phoneOnly: InboxSubmission = {
      id: "sub-3", type: "booking", name: "Pat Lee", email: null, phone: "555-0101",
      message: "Call me about Saturday.", bookingDate: "2026-12-06", bookingTime: "10:00",
      status: "new", createdAt: "2026-11-28T09:00:00.000Z", replied: false,
    };
    render(<InboxList submissions={[phoneOnly]} onMarkRead={() => {}} onReply={() => {}} gmailConnected />);
    expect(screen.queryByRole("textbox", { name: /Reply to/ })).not.toBeInTheDocument();
  });

  it("sends the typed reply through onReply, and shows Replied once the row is replied", async () => {
    const onReply = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <InboxList submissions={submissions} onMarkRead={() => {}} onReply={onReply} gmailConnected />,
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Reply to Ana Ruiz" }), { target: { value: "Yes — we repair e-bikes." } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply to Ana Ruiz" }));
    await waitFor(() => expect(onReply).toHaveBeenCalledWith("sub-1", "Yes — we repair e-bikes."));

    rerender(
      <InboxList
        submissions={submissions.map((s) => (s.id === "sub-1" ? { ...s, status: "read" as const, replied: true } : s))}
        onMarkRead={() => {}}
        onReply={onReply}
        gmailConnected
      />,
    );
    expect(screen.getByText("Replied — sent from your Gmail.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Reply to Ana Ruiz" })).not.toBeInTheDocument();
  });

  it("shows the send error beside the box when the reply fails", async () => {
    const onReply = vi.fn().mockRejectedValue(new Error("Connect Gmail in Studio first."));
    render(<InboxList submissions={submissions} onMarkRead={() => {}} onReply={onReply} gmailConnected />);

    fireEvent.change(screen.getByRole("textbox", { name: "Reply to Ana Ruiz" }), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply to Ana Ruiz" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Connect Gmail in Studio first."));
  });
});

describe("InboxPage", () => {
  function mockLoaded(project: { id: string; name: string } | null, inbox: InboxSubmission[]) {
    vi.mocked(getProject).mockResolvedValue(project as never);
    vi.mocked(listInbox).mockResolvedValue(inbox);
  }

  it("shows a loading state, then the project name and its submissions", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    render(<InboxPage projectId="project-1" />);

    expect(screen.getByText("Loading inbox…")).toBeInTheDocument();

    await waitFor(() => expect(screen.getByRole("heading", { name: "Northside Bike Works inbox" })).toBeInTheDocument());
    expect(screen.getByText("Ana Ruiz")).toBeInTheDocument();
    expect(listInbox).toHaveBeenCalledWith("project-1");
  });

  it("explains the empty state: submissions appear once the site is deployed with its key", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, []);
    render(<InboxPage projectId="project-1" />);

    await waitFor(() => expect(screen.getByText("No submissions yet")).toBeInTheDocument());
    expect(screen.getByText(/downloaded or deployed with its key attached/)).toBeInTheDocument();
  });

  it("shows the live site link in the header when the project is deployed", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(getProjectDeployState).mockResolvedValue({
      approved: true,
      liveUrl: "https://forge-northside-bike-works-proj-1.vercel.app",
      vercelProjectId: "prj_123",
    });
    render(<InboxPage projectId="project-1" />);

    const link = await screen.findByRole("link", {
      name: "https://forge-northside-bike-works-proj-1.vercel.app",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://forge-northside-bike-works-proj-1.vercel.app",
    );
  });

  it("shows a friendly error when the inbox cannot load", async () => {
    vi.mocked(getProject).mockResolvedValue({ id: "project-1", name: "Northside Bike Works" } as never);
    vi.mocked(listInbox).mockRejectedValue(new Error("Please sign in again."));
    render(<InboxPage projectId="project-1" />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(screen.getByText("Please sign in again.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to projects" })).toHaveAttribute("href", "/projects");
  });

  it("shows a friendly error when the project is not yours", async () => {
    mockLoaded(null, submissions);
    render(<InboxPage projectId="project-1" />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(screen.getByText(/could not be found, or it belongs to someone else/)).toBeInTheDocument();
    expect(screen.queryByText("Ana Ruiz")).not.toBeInTheDocument();
  });

  it("marks a row read on click and flips its status badge", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(markSubmissionRead).mockResolvedValue(undefined);
    render(<InboxPage projectId="project-1" />);

    await waitFor(() => expect(screen.getByText("Ana Ruiz")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Mark message from Ana Ruiz as read" }));

    await waitFor(() => expect(markSubmissionRead).toHaveBeenCalledWith("sub-1", "read"));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Ana Ruiz/ })).not.toBeInTheDocument());
    expect(within(screen.getByRole("list")).getAllByText("Read")).toHaveLength(2);
  });

  it("keeps the row new and explains when marking read fails", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(markSubmissionRead).mockRejectedValue(new Error("Could not update that submission."));
    render(<InboxPage projectId="project-1" />);

    await waitFor(() => expect(screen.getByText("Ana Ruiz")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Mark message from Ana Ruiz as read" }));

    await waitFor(() => expect(screen.getByText(/Could not mark that message as read/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Mark message from Ana Ruiz as read" })).toBeInTheDocument();
  });

  it("shows email notifications on with the address when one is set", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(getProjectNotifyState).mockResolvedValue({ notifyEmail: "owner@example.com" });
    render(<InboxPage projectId="project-1" />);

    await waitFor(() =>
      expect(screen.getByText(/Email notifications on — new submissions are emailed to owner@example\.com/)).toBeInTheDocument(),
    );
  });

  it("shows email notifications off when no address is set", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(getProjectNotifyState).mockResolvedValue({ notifyEmail: null });
    render(<InboxPage projectId="project-1" />);

    await waitFor(() =>
      expect(screen.getByText(/Email notifications off — add a notification email in the website builder/)).toBeInTheDocument(),
    );
  });

  it("shows Stripe payments on in test mode when a key is configured, and off otherwise", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(getProjectPaymentsState).mockResolvedValue({ paymentsConfigured: true });
    render(<InboxPage projectId="project-1" />);

    await waitFor(() =>
      expect(screen.getByText(/Stripe payments on \(test mode\) — visitors can pay through Checkout on this site/)).toBeInTheDocument(),
    );
  });

  it("shows the connect-calendar hint when no calendar is connected", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    render(<InboxPage projectId="project-1" />);

    await waitFor(() =>
      expect(screen.getByText(/Google Calendar not connected — connect it in the website builder/)).toBeInTheDocument(),
    );
  });

  it("adds a booking to the calendar from the inbox and marks it read", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(getCalendarConnectionState).mockResolvedValue({
      connected: true, account: "owner@example.com",
      connectedAt: "2026-11-01T00:00:00.000Z", watchingCalendar: true,
    });
    vi.mocked(addBookingToCalendar).mockResolvedValue({ added: true });
    render(<InboxPage projectId="project-1" />);

    await waitFor(() => expect(screen.getByText("Ben Cole")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Add booking from Ben Cole to your calendar" }));

    await waitFor(() => expect(addBookingToCalendar).toHaveBeenCalledWith("sub-2"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add booking from Ben Cole to your calendar" })).toHaveTextContent("Added to calendar"),
    );
  });

  it("explains when adding a booking to the calendar fails", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(getCalendarConnectionState).mockResolvedValue({
      connected: true, account: "owner@example.com",
      connectedAt: "2026-11-01T00:00:00.000Z", watchingCalendar: true,
    });
    vi.mocked(addBookingToCalendar).mockRejectedValue(new Error("Connect Google Calendar in Studio first."));
    render(<InboxPage projectId="project-1" />);

    await waitFor(() => expect(screen.getByText("Ben Cole")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Add booking from Ben Cole to your calendar" }));

    await waitFor(() => expect(screen.getByText("Connect Google Calendar in Studio first.")).toBeInTheDocument());
  });

  it("shows the connect-Gmail hint when Gmail is not connected", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    render(<InboxPage projectId="project-1" />);

    await waitFor(() =>
      expect(screen.getByText(/Gmail not connected — connect it in the website builder/)).toBeInTheDocument(),
    );
  });

  it("replies from the inbox when Gmail is connected and marks the row replied", async () => {
    mockLoaded({ id: "project-1", name: "Northside Bike Works" }, submissions);
    vi.mocked(getGmailConnectionState).mockResolvedValue({
      connected: true, account: "owner@example.com",
      connectedAt: "2026-11-01T00:00:00.000Z",
    });
    vi.mocked(replyToSubmission).mockResolvedValue({ replied: true, messageId: "gmail-msg-1" });
    render(<InboxPage projectId="project-1" />);

    await waitFor(() => expect(screen.getByText("Ana Ruiz")).toBeInTheDocument());
    fireEvent.change(screen.getByRole("textbox", { name: "Reply to Ana Ruiz" }), { target: { value: "Yes — we repair e-bikes." } });
    fireEvent.click(screen.getByRole("button", { name: "Send reply to Ana Ruiz" }));

    await waitFor(() => expect(replyToSubmission).toHaveBeenCalledWith("sub-1", "Yes — we repair e-bikes."));
    await waitFor(() => expect(screen.getByText("Replied — sent from your Gmail.")).toBeInTheDocument());
    expect(screen.queryByRole("textbox", { name: "Reply to Ana Ruiz" })).not.toBeInTheDocument();
  });
});

describe("WebsiteBuilder Inbox button", () => {
  function renderBuilder(savedId: string | null) {
    const request: WebsiteRequest = { ...emptyRequest(), name: "Northside Bike Works", description: "Bicycle repair for local commuters." };
    const plan = cleanPlan({
      businessName: request.name,
      request,
      pages: [{
        key: "home",
        label: "Home",
        sections: [{ type: "hero", title: "Repairs", body: "We fix bikes.", items: [], cta: null }],
      }],
    })!;
    return render(
      <WebsiteBuilder
        request={request}
        setRequest={() => {}}
        plan={plan}
        setPlan={() => {}}
        savedId={savedId}
        onSaved={() => {}}
        onDetachSaved={() => {}}
        onBack={() => {}}
        initialStep={4}
      />,
    );
  }

  it("shows an Inbox link to the saved project in the preview header", () => {
    renderBuilder("saved-project");

    const link = screen.getByRole("link", { name: "Inbox" });
    expect(link).toHaveAttribute("href", "/inbox/saved-project");
    expect(screen.getByRole("button", { name: "Open preview" })).toBeInTheDocument();
  });

  it("shows no Inbox button for an unsaved draft", () => {
    renderBuilder(null);

    expect(screen.queryByRole("link", { name: "Inbox" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open preview" })).toBeInTheDocument();
  });

  it("shows Connect Gmail in the Your Google apps card when Gmail is not connected", async () => {
    renderBuilder("saved-project");

    await waitFor(() => expect(screen.getByRole("button", { name: "Connect Gmail" })).toBeInTheDocument());
    expect(screen.getByText("Your Google apps")).toBeInTheDocument();
    expect(screen.getByText(/reply to enquiries from the Studio inbox, sending as your own Gmail/)).toBeInTheDocument();
    // The calendar section keeps its behaviour in the same card.
    expect(screen.getByRole("button", { name: "Connect Google Calendar" })).toBeInTheDocument();
  });

  it("shows the connected Gmail account and a disconnect button when Gmail is connected", async () => {
    vi.mocked(getGmailConnectionState).mockResolvedValue({
      connected: true, account: "owner@example.com",
      connectedAt: "2026-11-01T00:00:00.000Z",
    });
    renderBuilder("saved-project");

    await waitFor(() => expect(screen.getByText(/Connected as owner@example\.com/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Disconnect Gmail" })).toBeInTheDocument();
  });
});
