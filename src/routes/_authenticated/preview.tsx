import { createFileRoute } from "@tanstack/react-router";

import { DraftPreviewPage } from "@/components/studio/draft-preview-page";

export const Route = createFileRoute("/_authenticated/preview")({
  head: () => ({
    meta: [
      { title: "Preview — Forge AI" },
      { name: "description", content: "A full-page preview of your current website draft, at desktop, tablet and phone widths." },
    ],
  }),
  component: DraftPreviewPage,
});
