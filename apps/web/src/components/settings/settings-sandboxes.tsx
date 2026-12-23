import { API_KEY_PROVIDERS, isApiKeyBackend, SANDBOX_BACKENDS, SANDBOX_PROVIDERS } from "@kael/shared/sandbox-backends";

import { BloodScreen } from "#/blood/blood-screen";

const FACTS = {
  providers: SANDBOX_BACKENDS.map((id) => {
    const { label, features, note } = SANDBOX_PROVIDERS[id];
    const { keyUrl, keyHint } = isApiKeyBackend(id) ? API_KEY_PROVIDERS[id] : { keyUrl: "", keyHint: "" };
    return { id, label, features: [...features], note, keyUrl, keyHint };
  }),
};

export function SettingsSandboxes() {
  return <BloodScreen name="settings.sandboxes" facts={FACTS} />;
}
