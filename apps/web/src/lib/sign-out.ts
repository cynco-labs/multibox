import { clearComposerDrafts } from "#/lib/composer-drafts";

export function signOutOfApp(signOut: (options: { returnTo: string }) => Promise<unknown>) {
  clearComposerDrafts();
  void signOut({ returnTo: window.location.origin });
}
