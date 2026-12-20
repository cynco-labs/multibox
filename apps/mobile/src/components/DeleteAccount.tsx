import { ACCOUNT_DELETION_PHRASE, confirmsAccountDeletion } from "@multibox/shared/web-api";
import { Trash2 } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { useAuth } from "../auth/AuthProvider";
import { useAppTheme } from "../hooks/useAppTheme";
import { ErrorNotice } from "./ui";

const FAILED = "Could not delete your account. Try again.";

export function DeleteAccount() {
  const theme = useAppTheme();
  const { deleteAccount } = useAuth();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  const confirmed = confirmsAccountDeletion(typed);

  const close = () => {
    setOpen(false);
    setTyped("");
    setError(undefined);
  };

  const remove = async () => {
    setDeleting(true);
    setError(undefined);
    try {
      await deleteAccount(typed);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : FAILED);
      setDeleting(false);
    }
  };

  if (!open) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.trigger, { backgroundColor: pressed ? theme.dangerSoft : "transparent" }]}
      >
        <Trash2 color={theme.danger} size={16} />
        <Text style={[styles.triggerText, { color: theme.danger }]}>Delete account</Text>
      </Pressable>
    );
  }

  return (
    <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.danger }]}>
      <Text style={[styles.title, { color: theme.ink }]}>Delete your account?</Text>
      <Text style={[styles.body, { color: theme.muted }]}>
        This deletes your projects, threads, Drive files, uploads and saved keys, disconnects GitHub, ChatGPT, Boat,
        Sail, BoxCompute and Bruny, and deletes the machines Multibox created. Work that was not pushed is lost. This cannot be undone.
      </Text>
      <Text style={[styles.body, { color: theme.muted }]}>
        Type <Text style={{ color: theme.ink, fontFamily: "DMSans_700Bold" }}>{ACCOUNT_DELETION_PHRASE}</Text> to confirm.
      </Text>
      <TextInput
        accessibilityLabel={`Type ${ACCOUNT_DELETION_PHRASE} to confirm`}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!deleting}
        value={typed}
        onChangeText={setTyped}
        placeholder={ACCOUNT_DELETION_PHRASE}
        placeholderTextColor={theme.faint}
        style={[styles.input, { color: theme.ink, borderColor: theme.line, backgroundColor: theme.surfaceSoft }]}
      />
      {error ? <ErrorNotice message={error} /> : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={deleting}
          onPress={close}
          style={[styles.action, { borderColor: theme.line }]}
        >
          <Text style={[styles.actionText, { color: theme.ink }]}>Cancel</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !confirmed || deleting }}
          disabled={!confirmed || deleting}
          onPress={() => void remove()}
          style={[styles.action, { backgroundColor: theme.danger, borderColor: theme.danger, opacity: confirmed ? 1 : 0.45 }]}
        >
          {deleting ? <ActivityIndicator color="#FFFFFF" size="small" /> : null}
          <Text style={[styles.actionText, { color: "#FFFFFF" }]}>{deleting ? "Deleting…" : "Delete account"}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  trigger: { minHeight: 44, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  triggerText: { fontFamily: "DMSans_500Medium", fontSize: 14 },
  panel: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 22, padding: 14, gap: 10 },
  title: { fontFamily: "DMSans_700Bold", fontSize: 16, letterSpacing: -0.3 },
  body: { fontFamily: "DMSans_400Regular", fontSize: 13, lineHeight: 19 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, minHeight: 44, paddingHorizontal: 12, fontFamily: "DMSans_400Regular", fontSize: 15 },
  actions: { flexDirection: "row", gap: 8 },
  action: { flex: 1, minHeight: 44, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  actionText: { fontFamily: "DMSans_700Bold", fontSize: 14 },
});
