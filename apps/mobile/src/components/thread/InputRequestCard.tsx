import type { InputRequest } from "@kael/backend/convex/lib/inputRequest";
import { EMPTY_INPUT_DRAFT, inputAnswerText, inputDraftAnswer, inputDraftAnswers, type InputDraft } from "@kael/shared/input-request";
import { CircleAlert, X } from "lucide-react-native";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useAppTheme } from "../../hooks/useAppTheme";

function CardButton({ label, primary, disabled, onPress }: { label: string; primary?: boolean; disabled?: boolean; onPress: () => void }) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, primary && { backgroundColor: theme.accent }, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}
    >
      <Text style={[styles.buttonText, { color: primary ? theme.accentInk : theme.muted }]}>{label}</Text>
    </Pressable>
  );
}

export function InputRequestCard({ request, disabled, onAnswer, onDismiss }: {
  request: Pick<InputRequest, "questions">;
  disabled: boolean;
  onAnswer: (text: string) => void;
  onDismiss: () => void;
}) {
  const theme = useAppTheme();
  const { questions } = request;
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<InputDraft[]>(() => questions.map(() => EMPTY_INPUT_DRAFT));
  const question = questions[index];
  if (!question) return null;
  const draft = drafts[index] ?? EMPTY_INPUT_DRAFT;
  const last = index === questions.length - 1;
  const setDraft = (next: InputDraft) => setDrafts((current) => current.map((item, position) => position === index ? next : item));

  return (
    <View accessibilityLabel="Needs you" style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
      <View style={styles.header}>
        <CircleAlert color={theme.muted} size={15} />
        <Text style={[styles.title, { color: theme.ink }]}>Needs you</Text>
        {questions.length > 1 ? <Text style={[styles.count, { color: theme.muted }]}>{index + 1} of {questions.length}</Text> : null}
        <Pressable accessibilityLabel="Dismiss the question" accessibilityRole="button" hitSlop={8} onPress={onDismiss} style={styles.dismiss}>
          <X color={theme.muted} size={16} />
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="always" style={styles.body}>
        <Text style={[styles.question, { color: theme.ink }]}>{question.question}</Text>
        {question.options.map((option, position) => {
          const picked = draft.option === position;
          return (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: picked }}
              key={`${index}:${position}`}
              onPress={() => setDraft({ ...draft, option: position })}
              style={({ pressed }) => [styles.option, { borderColor: picked ? theme.ink : theme.line, opacity: pressed ? 0.6 : 1 }]}
            >
              <Text style={[styles.label, { color: theme.ink }]}>{option.label}</Text>
              {option.description ? <Text style={[styles.description, { color: theme.muted }]}>{option.description}</Text> : null}
            </Pressable>
          );
        })}
        <TextInput
          accessibilityLabel="Your own answer"
          key={`${index}:own`}
          onChangeText={(text) => setDraft({ text })}
          placeholder="Or type your own answer"
          placeholderTextColor={theme.faint}
          style={[styles.input, { borderColor: theme.line, color: theme.ink }]}
          value={draft.text}
        />
      </ScrollView>
      <View style={styles.actions}>
        {index > 0 ? <CardButton label="Back" onPress={() => setIndex(index - 1)} /> : null}
        <CardButton
          disabled={!inputDraftAnswer(question, draft) || (last && disabled)}
          label={last ? "Send" : "Next"}
          onPress={() => last ? onAnswer(inputAnswerText(questions, inputDraftAnswers(questions, drafts))) : setIndex(index + 1)}
          primary
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, paddingHorizontal: 13, paddingVertical: 9, marginBottom: 7 },
  header: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { fontFamily: "DMSans_700Bold", fontSize: 13 },
  count: { fontFamily: "DMSans_400Regular", fontSize: 12 },
  dismiss: { marginLeft: "auto", width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  body: { maxHeight: 300 },
  question: { fontFamily: "DMSans_400Regular", fontSize: 15, lineHeight: 21, paddingTop: 2, paddingBottom: 8 },
  option: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 9, marginBottom: 6 },
  label: { fontFamily: "DMSans_400Regular", fontSize: 14, lineHeight: 19 },
  description: { fontFamily: "DMSans_400Regular", fontSize: 12, lineHeight: 17 },
  input: { borderWidth: 1, borderRadius: 12, minHeight: 42, paddingHorizontal: 11, fontFamily: "DMSans_400Regular", fontSize: 14 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 6, paddingTop: 8 },
  button: { minHeight: 34, borderRadius: 17, paddingHorizontal: 16, alignItems: "center", justifyContent: "center" },
  buttonText: { fontFamily: "DMSans_700Bold", fontSize: 13 },
});
