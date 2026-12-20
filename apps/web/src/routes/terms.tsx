import { createFileRoute } from "@tanstack/react-router";

import { LegalPage } from "#/components/legal-page";
import termsOfService from "#/legal/terms.md?raw";

function TermsOfService() {
  return <LegalPage markdown={termsOfService} />;
}

export const Route = createFileRoute("/terms")({
  head: () => ({ meta: [{ title: "Multibox | Terms of Service" }] }),
  component: TermsOfService,
});
