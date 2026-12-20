import { ACCOUNT_DELETION_PHRASE, confirmsAccountDeletion } from "@multibox/shared/web-api";
import { createFileRoute } from "@tanstack/react-router";
import { Effect, Schema } from "effect";

import { deleteAccount, sessionClearingCookies } from "#/lib/account-deletion-server";
import { ApiError, decodeBody, NO_STORE_HEADERS, runRoute } from "#/lib/api-route-server";
import { WorkOSSession } from "#/lib/workos-session";

const notConfirmed = new ApiError({
  status: 400,
  code: "NOT_CONFIRMED",
  message: `Type "${ACCOUNT_DELETION_PHRASE}" to delete your account.`,
});

const removeAccount = Effect.gen(function* () {
  const auth = yield* WorkOSSession.use((session) => session.requireAuth);
  const { confirmation } = yield* decodeBody(Schema.Struct({ confirmation: Schema.String }), notConfirmed);
  if (!confirmsAccountDeletion(confirmation)) return yield* notConfirmed;
  yield* deleteAccount(auth);
  const headers = new Headers(NO_STORE_HEADERS);
  for (const cookie of yield* sessionClearingCookies) headers.append("Set-Cookie", cookie);
  return Response.json({ deleted: true }, { headers });
});

export const Route = createFileRoute("/api/account")({
  server: {
    handlers: {
      DELETE: ({ request }) => runRoute(request, removeAccount, {
        status: 500,
        code: "ACCOUNT_DELETION_FAILED",
        message: "Could not delete your account. Try again.",
      }),
    },
  },
});
