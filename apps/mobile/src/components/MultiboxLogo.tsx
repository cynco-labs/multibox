import { View } from "react-native";
import { Path, Svg } from "react-native-svg";

import { useAppTheme } from "../hooks/useAppTheme";

export function MultiboxLogo() {
  const theme = useAppTheme();
  return (
    <View
      accessible
      accessibilityLabel="Multibox"
      accessibilityRole="image"
      style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
    >
      <Svg width={40} height={40} viewBox="-2.4 -2.4 12.8 12.8">
        <Path
          fill={theme.ink}
          fillRule="evenodd"
          d="M.5 -2.4H7.5A2.9 2.9 0 0 1 10.4 .5V7.5A2.9 2.9 0 0 1 7.5 10.4H.5A2.9 2.9 0 0 1 -2.4 7.5V.5A2.9 2.9 0 0 1 .5 -2.4ZM1 0H7V1H8V8H6V2H5V8H3V2H2V8H0V1H1Z"
        />
      </Svg>
      <Svg width={138} height={28} viewBox="0 -3 69 14" fill={theme.ink}>
        <Path fillRule="evenodd" d="M1 0H11V1H12V8H10V2H7V8H5V2H2V8H0V1H1ZM14 0H16V5H17V6H19V5H20V0H22V6H21V7H20V8H16V7H15V6H14ZM24 -3H26V5H27V6H28V8H26V7H25V6H24ZM30 -3H32V0H35V2H32V5H33V6H35V8H32V7H31V6H30V2H29V0H30ZM37 0H39V8H37ZM37 -3H39V-1H37ZM41 -3H43V0H45C47.209 0 49 1.791 49 4C49 6.209 47.209 8 45 8C42.791 8 41 6.209 41 4ZM45 2C43.895 2 43 2.895 43 4C43 5.105 43.895 6 45 6C46.105 6 47 5.105 47 4C47 2.895 46.105 2 45 2ZM53 0H55C57.209 0 59 1.791 59 4C59 6.209 57.209 8 55 8H53V7H52V6H51V2H52V1H53ZM55 2H54V3H53V5H54V6H55C56.105 6 57 5.105 57 4C57 2.895 56.105 2 55 2ZM61 0H63V1H64V2H66V1H67V0H69V2H68V3H67V5H68V6H69V8H67V7H66V6H64V7H63V8H61V6H62V5H63V3H62V2H61Z" />
      </Svg>
    </View>
  );
}
