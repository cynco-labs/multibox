import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "Multibox",
  slug: "multibox",
  scheme: "multibox",
  version: "0.1.0",
  icon: "./assets/icon.png",
  orientation: "portrait",
  platforms: ["ios", "android"],
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: "com.multibox.app",
    supportsTablet: true,
  },
  android: {
    package: "com.multibox.app",
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#0a0a0a",
    },
    predictiveBackGestureEnabled: true,
  },
  plugins: [
    "expo-image",
    "expo-secure-store",
    "expo-web-browser",
    [
      "expo-image-picker",
      {
        photosPermission: "Multibox uses selected photos only when you attach them to an agent task.",
      },
    ],
  ],
};

export default config;
