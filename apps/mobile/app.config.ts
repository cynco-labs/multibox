import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "Kael",
  slug: "multibox",
  scheme: "multibox",
  version: "0.1.0",
  icon: "./assets/icon.png",
  orientation: "portrait",
  platforms: ["ios", "android"],
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: "ai.cynco.multibox",
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: "ai.cynco.multibox",
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#0B0B0F",
    },
    predictiveBackGestureEnabled: true,
  },
  plugins: [
    "expo-image",
    "expo-notifications",
    "expo-secure-store",
    "expo-web-browser",
    [
      "expo-image-picker",
      {
        photosPermission: "Kael uses selected photos only when you attach them to an agent task.",
      },
    ],
  ],
};

export default config;
