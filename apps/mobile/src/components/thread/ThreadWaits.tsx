import { type ThreadWait, waitDetail } from "@kael/shared/thread-wait";
import { Clock } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useAppTheme } from "../../hooks/useAppTheme";

export function ThreadWaits({ waits, onStop }: { waits: ReadonlyArray<ThreadWait>; onStop: (waitIds: string[]) => void }) {
  const theme = useAppTheme();
  const now = Date.now();
  return (
    <View accessibilityLabel="Waiting" style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      {waits.map((wait) => (
        <View key={wait.waitId} style={styles.row}>
          <Clock color={theme.muted} size={15} />
          <View style={styles.text}>
            <Text numberOfLines={2} style={[styles.note, { color: theme.ink }]}>Waiting: {wait.note}</Text>
            <Text numberOfLines={1} style={[styles.detail, { color: theme.muted }]}>{waitDetail(wait, now)}</Text>
          </View>
          <Pressable
            accessibilityLabel={`Stop waiting: ${wait.note}`}
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onStop([wait.waitId])}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Text style={[styles.stop, { color: theme.muted }]}>Stop</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, paddingHorizontal: 13, paddingVertical: 6, marginBottom: 7 },
  row: { flexDirection: "row", alignItems: "center", gap: 9, paddingVertical: 5 },
  text: { flex: 1, minWidth: 0 },
  note: { fontFamily: "DMSans_400Regular", fontSize: 14, lineHeight: 19 },
  detail: { fontFamily: "DMSans_400Regular", fontSize: 12, lineHeight: 17 },
  stop: { fontFamily: "DMSans_700Bold", fontSize: 13 },
});
