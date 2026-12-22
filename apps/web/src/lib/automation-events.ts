import { type AutomationGithubEvent, MAX_AUTOMATION_CONTEXT_LENGTH } from "@kael/shared/automation";
import { Option, Schema } from "effect";

const BRANCH_REF = "refs/heads/";
const MAX_LISTED_COMMITS = 20;

export interface GithubAutomationEvent {
  readonly match: {
    readonly repository: string;
    readonly repositoryId: number;
    readonly event: AutomationGithubEvent;
    readonly branch: string;
  };
  readonly actor: string;
  readonly summary: string;
  readonly context: string;
}

const origin = {
  repository: Schema.Struct({ id: Schema.Number, full_name: Schema.String }),
  sender: Schema.Struct({ login: Schema.String }),
};

const PullRequestOpened = Schema.fromJsonString(Schema.Struct({
  ...origin,
  action: Schema.Literal("opened"),
  pull_request: Schema.Struct({
    number: Schema.Number,
    title: Schema.String,
    html_url: Schema.String,
    body: Schema.optional(Schema.NullOr(Schema.String)),
    draft: Schema.optional(Schema.Boolean),
    head: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
    base: Schema.Struct({ ref: Schema.String }),
  }),
}));

const Push = Schema.fromJsonString(Schema.Struct({
  ...origin,
  ref: Schema.String,
  after: Schema.String,
  compare: Schema.String,
  deleted: Schema.optional(Schema.Boolean),
  commits: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, message: Schema.String }))),
}));

const eventText = (lines: ReadonlyArray<string>) => lines.join("\n").slice(0, MAX_AUTOMATION_CONTEXT_LENGTH + 1);

function pullRequestOpened(body: string): GithubAutomationEvent | undefined {
  const decoded = Schema.decodeUnknownOption(PullRequestOpened)(body);
  if (Option.isNone(decoded)) return undefined;
  const { repository, sender, pull_request: pull } = decoded.value;
  return {
    match: { repository: repository.full_name, repositoryId: repository.id, event: "pull_request_opened", branch: pull.head.ref },
    actor: sender.login,
    summary: `Pull request #${pull.number} opened`,
    context: eventText([
      `Pull request: #${pull.number}${pull.draft ? " (draft)" : ""}`,
      `URL: ${pull.html_url}`,
      `Opened by: ${sender.login}`,
      `Branch: ${pull.head.ref} at ${pull.head.sha}, into ${pull.base.ref}`,
      `Title: ${pull.title}`,
      `Description:\n${pull.body?.trim() || "None"}`,
    ]),
  };
}

function pushed(body: string): GithubAutomationEvent | undefined {
  const decoded = Schema.decodeUnknownOption(Push)(body);
  if (Option.isNone(decoded)) return undefined;
  const { repository, sender, ref, after, compare, deleted, commits = [] } = decoded.value;
  if (deleted || !ref.startsWith(BRANCH_REF)) return undefined;
  const branch = ref.slice(BRANCH_REF.length);
  return {
    match: { repository: repository.full_name, repositoryId: repository.id, event: "push", branch },
    actor: sender.login,
    summary: `Push to ${branch}`,
    context: eventText([
      `Branch: ${branch}, now at ${after}`,
      `Pushed by: ${sender.login}`,
      `Changes: ${compare}`,
      `Commits (${commits.length > MAX_LISTED_COMMITS ? `the last ${MAX_LISTED_COMMITS} of ${commits.length}` : commits.length}):`,
      ...commits.slice(-MAX_LISTED_COMMITS).map(({ id, message }) => `- ${id.slice(0, 12)} ${message.split("\n")[0]}`),
    ]),
  };
}

export function githubAutomationEvent(event: string, body: string): GithubAutomationEvent | undefined {
  if (event === "pull_request") return pullRequestOpened(body);
  return event === "push" ? pushed(body) : undefined;
}
