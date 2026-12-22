# Kael Mobile

The Expo client mirrors Kael's web workflow with a mobile-native project list,
thread chat, Git controls, terminal access, sandbox environment variables, pull
requests, settings, image prompts, and unified diff review. The remote desktop
surface is intentionally omitted.

The native theme mirrors the shared web tokens from `packages/ui`: neutral
canvas and surfaces, pale-magenta primary actions, matching operational colors,
and Inter typography. Appearance can follow the device or be pinned to Light or
Dark from Settings.

## Configuration

Copy `.env.example` to `.env` and set:

- `EXPO_PUBLIC_CONVEX_URL` to the same deployment used by `apps/web`.
- `EXPO_PUBLIC_WEB_URL` to a reachable HTTPS deployment of `apps/web`.
- `EXPO_PUBLIC_ATTACHMENT_ORIGIN` to the exact HTTPS origin used by signed R2
  download URLs. With the standard R2 S3 endpoint, this is usually
  `https://<bucket>.<account-id>.r2.cloudflarestorage.com`. Mobile renders
  persisted attachment images only from this origin.
- `EXPO_PUBLIC_TRUSTED_FILE_HOSTS` (optional) to a comma-separated list of
  extra hosts whose in-chat images may auto-load — exact hostnames, or suffixes
  with a leading dot. The configured attachment, web, and Convex origins are
  trusted automatically; every other remote image stays behind a tap-to-load
  placeholder so agent-authored content cannot silently phone home. Add your
  sandbox preview domain here if agent screenshots should render inline.

Add `multibox://auth/callback` to the Redirects list for the same WorkOS
application used by Convex. The mobile app uses PKCE; the web backend performs
the confidential code exchange and refreshes the session tokens.

The web deployment must also have its existing `WORKOS_CLIENT_ID`,
`WORKOS_API_KEY`, and Convex configuration.

## Run

Use `pnpm --filter @kael/mobile start`. A development build is recommended
for testing the custom `multibox://` authentication callback.

## Release

The app ships as `ai.cynco.multibox` on iOS and Android. `eas.json` builds it
against the production deployment: `development` makes a development build,
`preview` an internal build for testers, and `production` a store build. EAS
keeps the build numbers and raises them on every production build.

Once, with the Expo account that will own the app:

1. `npx eas-cli login`, then
   `npx eas-cli init` in `apps/mobile`, and add the
   `extra.eas.projectId` it prints to `app.config.ts`.
2. `npx eas-cli credentials` in `apps/mobile` to let EAS manage
   the iOS signing certificate and provisioning profile with your Apple
   Developer account, and to upload a Google Play service account key.
3. In the same `credentials` command, let EAS create an Apple push key, and
   upload a Firebase service account key for Android push (FCM V1). The
   `google-services.json` of that Firebase app goes in `apps/mobile`, named by
   `android.googleServicesFile` in `app.config.ts`. Without the project id and
   these keys, **Settings → Notifications** cannot be turned on.
4. Create an Expo access token and save it as the `EXPO_TOKEN` secret of the
   `production` GitHub environment.

Then run the `mobile` workflow from the Actions tab. It builds the chosen
platforms and, with **submit** checked, sends the builds to App Store Connect
and Google Play.
