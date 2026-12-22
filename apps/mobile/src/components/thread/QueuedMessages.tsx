import { api } from "@kael/backend/convex/_generated/api";
import { queuedPromptPreview } from "@kael/shared/queued-prompt";
import type { FunctionReturnType } from "convex/server";
import { ArrowUp, CornerDownRight, ListEnd, Pencil, X, type LucideIcon } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useAppTheme } from "../../hooks/useAppTheme";

export type QueuedPrompt = FunctionReturnType<typeof api.promptQueue.list>[number];

type Action = (prompt: QueuedPrompt) => void;

function QueueButton({ label, icon: Icon, disabled, onPress }: {
  label: string;
  icon: LucideIcon;
  disabled: boolean;
  onPress: () => void;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={{ top: 6, bottom: 6 }}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { opacity: disabled ? 0.4 : pressed ? 0.55 : 1 }]}
    >
      <Icon color={theme.muted} size={16} />
    </Pressable>
  );
}

function waitingLabel({ steer }: QueuedPrompt, running: boolean) {
  if (!steer || !running) return "Queued";
  return steer === "next_step" ? "At the next step" : "When the turn ends";
}

export function QueuedMessages({ prompts, running, held, handingOff, disabled, onSendNow, onEdit, onDiscard }: {
  prompts: QueuedPrompt[];
  running: boolean;
  held: boolean;
  handingOff: boolean;
  disabled: boolean;
  onSendNow: Action;
  onEdit: Action;
  onDiscard: Action;
}) {
  const theme = useAppTheme();
  if (prompts.length === 0) return null;
  const nextId = handingOff ? prompts.find((prompt) => !prompt.error)?.promptId : undefined;
  const notice = prompts.find((prompt) => prompt.error)?.error
    ?? (held ? "The last run failed. Send a message to resume the queue." : undefined);

  return (
    <View
      accessibilityLabel="Queued messages"
      style={[styles.queue, { backgroundColor: theme.surface, borderColor: theme.line }]}
    >
      {notice ? <Text style={[styles.notice, { color: theme.danger }]}>{notice}</Text> : null}
      <ScrollView keyboardShouldPersistTaps="always" style={styles.list}>
        {prompts.map((prompt) => {
          const Icon = prompt.steer === "next_step" && running ? CornerDownRight : ListEnd;
          return (
            <View key={prompt.promptId} style={styles.row}>
              <Icon color={theme.faint} size={15} />
              <Text numberOfLines={1} style={[styles.preview, { color: theme.ink }]}>{queuedPromptPreview(prompt)}</Text>
              <Text style={[styles.status, { color: prompt.error ? theme.danger : theme.muted }]}>
                {prompt.error ? "Couldn't send" : prompt.promptId === nextId ? "Sending…" : waitingLabel(prompt, running)}
              </Text>
              <View style={styles.actions}>
                <QueueButton disabled={disabled} icon={ArrowUp} label="Send queued message now" onPress={() => onSendNow(prompt)} />
                <QueueButton disabled={disabled} icon={Pencil} label="Edit queued message" onPress={() => onEdit(prompt)} />
                <QueueButton disabled={disabled} icon={X} label="Discard queued message" onPress={() => onDiscard(prompt)} />
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  queue: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, paddingVertical: 4, marginBottom: 7 },
  list: { maxHeight: 148 },
  notice: { fontFamily: "DMSans_400Regular", fontSize: 13, lineHeight: 18, paddingHorizontal: 13, paddingTop: 6 },
  row: { minHeight: 40, paddingLeft: 13, paddingRight: 5, flexDirection: "row", alignItems: "center", gap: 8 },
  preview: { flex: 1, minWidth: 0, fontFamily: "DMSans_400Regular", fontSize: 14 },
  status: { fontFamily: "DMSans_400Regular", fontSize: 12 },
  actions: { flexDirection: "row" },
  button: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
});
