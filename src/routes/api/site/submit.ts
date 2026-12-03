import { createFileRoute } from "@tanstack/react-router";
import type { SubmissionsDb } from "../../../lib/site-submissions.server";

const respond = async (request: Request) => {
  const { createSubmitHandler } = await import("../../../lib/site-submissions.server");
  const { serverBackend } = await import("../../../lib/backend.server");
  const { sendEmail } = await import("../../../lib/email.server");
  // Workflow trigger (cloud workflow runner): the form-submission hook
  // runs the project owner's enabled "form" workflows for the new
  // submission. Best-effort inside the handler — a failing workflow
  // never fails the visitor's submission.
  const { createFormSubmissionTrigger } = await import(
    "../../../lib/workflow-runner/handlers.server"
  );
  const { realWorkflowDeps } = await import(
    "../../../lib/workflow-runner/route-deps.server"
  );
  // The real client satisfies SubmissionsDb structurally (verified: the
  // direct assignment typechecks), but checking it inline blows TS's
  // instantiation-depth budget on Supabase's recursive generics, so the
  // boundary cast keeps typecheck stable. The fake in the tests proves the
  // shape the handlers actually use.
  // Owner notification (design doc §2B) uses Foundable's own mailer —
  // never Resend — and is best-effort inside the handler: a failed
  // email never fails the visitor's submission. TURNSTILE_SECRET_KEY
  // is optional: unset means the Turnstile check is skipped entirely.
  return createSubmitHandler({
    db: serverBackend() as unknown as SubmissionsDb,
    sendEmail,
    turnstileSecret: process.env.TURNSTILE_SECRET_KEY,
    onSubmission: createFormSubmissionTrigger(await realWorkflowDeps()),
  })(request);
};

export const Route = createFileRoute("/api/site/submit")({
  server: { handlers: { POST: ({ request }) => respond(request) } },
});
