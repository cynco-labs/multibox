import { createFileRoute } from "@tanstack/react-router";

import { LegalPage } from "#/components/legal-page";
import privacyPolicy from "#/legal/privacy.md?raw";

function PrivacyPolicy() {
  return <LegalPage markdown={privacyPolicy} />;
}

export const Route = createFileRoute("/privacy")({
  head: () => ({ meta: [{ title: "Multibox | Privacy Policy" }] }),
  component: PrivacyPolicy,
});
