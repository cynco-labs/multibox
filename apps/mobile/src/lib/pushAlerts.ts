import { Effect, Option, Schema } from "effect";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { Preferences } from "../storage/Preferences";
import { decodeAlertedThread } from "./alertedThread";

export const PUSH_BLOCKED_MESSAGE = "Notifications are blocked. Allow them for Kael in your phone's settings, then try again.";

const isMissingProjectId = Schema.is(Schema.Struct({ code: Schema.Literal("ERR_NOTIFICATIONS_NO_EXPERIENCE_ID") }));

export function showAlertsUnlessViewing(viewedThreadId: () => string | undefined) {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const alerted = Option.getOrUndefined(decodeAlertedThread(notification.request.content.data));
      const show = !alerted || alerted.threadId !== viewedThreadId();
      return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
    },
  });
}

export async function requestPushToken({ prompt }: { prompt: boolean }): Promise<string | null> {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "Thread updates",
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  const { granted } = current.granted || !prompt ? current : await Notifications.requestPermissionsAsync();
  if (!granted) return null;
  try {
    return (await Notifications.getExpoPushTokenAsync()).data;
  } catch (error) {
    if (isMissingProjectId(error)) throw new Error("This build of Kael cannot receive notifications.");
    throw error;
  }
}

export const stopPushOnThisPhone = Effect.gen(function* () {
  const preferences = yield* Preferences;
  if (Option.isNone(yield* preferences.pushToken)) return;
  yield* Effect.tryPromise(() => Notifications.unregisterForNotificationsAsync());
  yield* preferences.setPushToken(null);
}).pipe(Effect.catch((error) => Effect.logWarning("Could not turn off notifications on this phone", error)));
