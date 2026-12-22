import type { NavigationContainerRefWithCurrent } from "@react-navigation/native";
import { useConvexAuth } from "convex/react";
import { Option } from "effect";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";

import { usePushAlerts } from "../hooks/usePushAlerts";
import { decodeAlertedThread } from "../lib/alertedThread";
import { showAlertsUnlessViewing } from "../lib/pushAlerts";
import type { RootStackParamList } from "../types";

export function ThreadAlerts({ navigation, ready }: {
  navigation: NavigationContainerRefWithCurrent<RootStackParamList>;
  ready: boolean;
}) {
  const { isAuthenticated } = useConvexAuth();
  const { refresh } = usePushAlerts();
  const response = Notifications.useLastNotificationResponse();

  useEffect(() => {
    showAlertsUnlessViewing(() => {
      const route = navigation.isReady() ? navigation.getCurrentRoute() : undefined;
      return route?.name === "Thread"
        ? Option.getOrUndefined(decodeAlertedThread(route.params))?.threadId
        : undefined;
    });
  }, [navigation]);

  useEffect(() => {
    if (!isAuthenticated) return;
    refresh().catch((error: unknown) => console.warn("Could not refresh notifications", error));
  }, [isAuthenticated, refresh]);

  useEffect(() => {
    if (!ready || !response) return;
    Notifications.clearLastNotificationResponse();
    const alerted = decodeAlertedThread(response.notification.request.content.data);
    if (Option.isSome(alerted)) navigation.navigate("Thread", alerted.value);
  }, [navigation, ready, response]);

  return null;
}
