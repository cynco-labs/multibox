import { ACCOUNT_API, ACCOUNT_DELETION_PHRASE, confirmsAccountDeletion } from "@multibox/shared/web-api";
import { Button } from "@multibox/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multibox/ui/components/dialog";
import { Loader, Trash } from "@multibox/ui/components/icons";
import { Input } from "@multibox/ui/components/input";
import { useState } from "react";

import { SettingsRow } from "#/components/settings/settings-section";
import { fetchJson } from "#/lib/fetch-json";

const FAILED = "Could not delete your account. Try again.";

export function DeleteAccountRow() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();

  const changeOpen = (next: boolean) => {
    if (deleting) return;
    setOpen(next);
    setTyped("");
    setError(undefined);
  };

  async function deleteAccount() {
    setDeleting(true);
    setError(undefined);
    try {
      await fetchJson(ACCOUNT_API, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: typed }),
        errorMessage: FAILED,
      });
      window.location.assign("/");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : FAILED);
      setDeleting(false);
    }
  }

  return (
    <SettingsRow label="Delete account" description="Permanently delete your account and everything in it.">
      <button
        type="button"
        onClick={() => changeOpen(true)}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-destructive/40 px-3 text-xs font-medium text-destructive outline-none transition-colors hover:bg-destructive/[0.08] focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Trash className="size-3.5" aria-hidden="true" />
        Delete account
      </button>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent className="max-w-[380px] gap-3 p-4" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle className="text-sm">Delete your account?</DialogTitle>
            <DialogDescription className="text-[12px] leading-5">
              This deletes your projects, threads, Drive files, uploads and saved keys, disconnects GitHub, ChatGPT,
              Boat, Sail, BoxCompute and Bruny, and deletes the machines Multibox created. Work that was not pushed is lost. This cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (confirmsAccountDeletion(typed) && !deleting) void deleteAccount();
            }}
          >
            <label className="flex flex-col gap-1.5 text-[12px] text-muted-foreground">
              <span>
                Type <span className="font-medium text-foreground">{ACCOUNT_DELETION_PHRASE}</span> to confirm.
              </span>
              <Input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                disabled={deleting}
                aria-label={`Type ${ACCOUNT_DELETION_PHRASE} to confirm`}
              />
            </label>
            {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : null}
            <DialogFooter className="flex-row justify-end gap-2">
              <Button type="button" variant="outline" size="sm" disabled={deleting} onClick={() => changeOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" size="sm" disabled={deleting || !confirmsAccountDeletion(typed)}>
                {deleting ? <Loader className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                {deleting ? "Deleting…" : "Delete account"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </SettingsRow>
  );
}
