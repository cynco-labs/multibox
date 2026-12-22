export const MAX_INPUT_QUESTIONS = 4;
export const MIN_INPUT_OPTIONS = 2;
export const MAX_INPUT_OPTIONS = 4;

export interface InputOption {
  readonly label: string;
  readonly description?: string;
}

export interface InputQuestion {
  readonly question: string;
  readonly options: ReadonlyArray<InputOption>;
}

const quoted = (text: string) => text.trim().split("\n").map((line) => `> ${line}`).join("\n");

export function inputAnswerText(questions: ReadonlyArray<InputQuestion>, answers: ReadonlyArray<string | undefined>) {
  return questions
    .map(({ question }, index) => `${quoted(question)}\n\n${answers[index]?.trim() || "No answer."}`)
    .join("\n\n");
}

export interface InputDraft {
  readonly option?: number;
  readonly text: string;
}

export const EMPTY_INPUT_DRAFT: InputDraft = { text: "" };

export function inputDraftAnswer(question: InputQuestion, draft: InputDraft = EMPTY_INPUT_DRAFT) {
  return draft.option === undefined ? draft.text.trim() || undefined : question.options[draft.option]?.label;
}

export function inputDraftAnswers(questions: ReadonlyArray<InputQuestion>, drafts: ReadonlyArray<InputDraft>) {
  return questions.map((question, index) => inputDraftAnswer(question, drafts[index]));
}
