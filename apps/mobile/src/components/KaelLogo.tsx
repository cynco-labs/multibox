import { Image } from "expo-image";
import { View } from "react-native";
import { Path, Svg } from "react-native-svg";

import { useAppTheme } from "../hooks/useAppTheme";

// The pixel mascot: hooded in dark mode, white-haired in light mode.
const MASCOT_DARK = require("../../assets/brand/mascot-dark.png");
const MASCOT_LIGHT = require("../../assets/brand/mascot-light.png");

export function KaelLogo() {
  const theme = useAppTheme();
  return (
    <View
      accessible
      accessibilityLabel="Kael"
      accessibilityRole="image"
      style={{ flexDirection: "row", alignItems: "center", gap: 10 }}
    >
      <Image
        source={theme.mode === "dark" ? MASCOT_DARK : MASCOT_LIGHT}
        style={{ width: 48, height: 48 }}
        contentFit="contain"
      />
      <Svg width={70} height={30} viewBox="7 -71 170 73" fill={theme.ink}>
        <Path d="M18.8 0L7.3 0L7.3-70L18.8-70L18.8-30.7L20.5-30.7L38.3-49.4L53.4-49.4L29.5-25.5L54.2 0L39.3 0L20.5-20.1L18.8-20.1L18.8 0M73.4 1.4Q68.2 1.4 64-0.4Q59.8-2.3 57.4-5.8Q54.9-9.3 54.9-14.4Q54.9-19.4 57.4-22.8Q59.8-26.2 64.1-28Q68.4-29.7 73.9-29.7L88.2-29.7L88.2-32.7Q88.2-36.6 85.8-39.1Q83.4-41.5 78.3-41.5Q73.3-41.5 70.8-39.2Q68.2-36.8 67.4-33.1L56.8-36.6Q58-40.5 60.7-43.7Q63.3-46.9 67.7-48.9Q72.1-50.8 78.5-50.8Q88.2-50.8 93.8-46Q99.3-41.1 99.3-31.9L99.3-12.5Q99.3-9.5 102.1-9.5L106.3-9.5L106.3 0L98.2 0Q94.6 0 92.3-1.8Q90-3.6 90-6.7L90-6.9L88.3-6.9Q87.7-5.5 86.2-3.5Q84.7-1.5 81.7 0Q78.6 1.4 73.4 1.4M75.3-8Q81-8 84.6-11.2Q88.2-14.5 88.2-20L88.2-21L74.6-21Q70.9-21 68.6-19.4Q66.3-17.8 66.3-14.7Q66.3-11.7 68.7-9.9Q71.1-8 75.3-8M133.3 1.4Q125.9 1.4 120.3-1.7Q114.6-4.9 111.5-10.7Q108.3-16.4 108.3-24.1L108.3-25.3Q108.3-33.1 111.4-38.8Q114.5-44.5 120.1-47.7Q125.7-50.8 133-50.8Q140.2-50.8 145.6-47.7Q151-44.5 154-38.8Q157-33.1 157-25.5L157-21.4L119.9-21.4Q120.1-15.6 124-12.1Q127.9-8.6 133.6-8.6Q139.2-8.6 141.9-11.1Q144.6-13.5 146-16.6L155.5-11.7Q154.1-9 151.5-6Q148.8-2.9 144.4-0.7Q140 1.4 133.3 1.4M120-30.1L145.3-30.1Q144.9-35 141.6-37.9Q138.2-40.8 132.9-40.8Q127.4-40.8 124.1-37.9Q120.8-35 120-30.1M176.3 0L164.8 0L164.8-70L176.3-70" />
      </Svg>
    </View>
  );
}
