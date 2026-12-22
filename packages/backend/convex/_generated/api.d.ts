/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accountDeletion from "../accountDeletion.js";
import type * as accountDeletionActions from "../accountDeletionActions.js";
import type * as agentMetrics from "../agentMetrics.js";
import type * as automations from "../automations.js";
import type * as autopilot from "../autopilot.js";
import type * as boatAccounts from "../boatAccounts.js";
import type * as crons from "../crons.js";
import type * as drive from "../drive.js";
import type * as http from "../http.js";
import type * as imageUploads from "../imageUploads.js";
import type * as inputRequests from "../inputRequests.js";
import type * as lib_accountDeletion from "../lib/accountDeletion.js";
import type * as lib_action from "../lib/action.js";
import type * as lib_agentMetrics from "../lib/agentMetrics.js";
import type * as lib_agentModels from "../lib/agentModels.js";
import type * as lib_agentPersistence from "../lib/agentPersistence.js";
import type * as lib_agentRun from "../lib/agentRun.js";
import type * as lib_alerts from "../lib/alerts.js";
import type * as lib_assistantPieces from "../lib/assistantPieces.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_automation from "../lib/automation.js";
import type * as lib_autopilot from "../lib/autopilot.js";
import type * as lib_boatAccount from "../lib/boatAccount.js";
import type * as lib_boatOAuth from "../lib/boatOAuth.js";
import type * as lib_cascadeDelete from "../lib/cascadeDelete.js";
import type * as lib_drive from "../lib/drive.js";
import type * as lib_driveValidators from "../lib/driveValidators.js";
import type * as lib_environmentCipher from "../lib/environmentCipher.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_gitStatus from "../lib/gitStatus.js";
import type * as lib_gitWorkflow from "../lib/gitWorkflow.js";
import type * as lib_githubPullRequest from "../lib/githubPullRequest.js";
import type * as lib_inputRequest from "../lib/inputRequest.js";
import type * as lib_messageTexts from "../lib/messageTexts.js";
import type * as lib_modelScorecard from "../lib/modelScorecard.js";
import type * as lib_newThread from "../lib/newThread.js";
import type * as lib_nodeRuntime from "../lib/nodeRuntime.js";
import type * as lib_pilot from "../lib/pilot.js";
import type * as lib_projectListRow from "../lib/projectListRow.js";
import type * as lib_projectRecency from "../lib/projectRecency.js";
import type * as lib_projectSandbox from "../lib/projectSandbox.js";
import type * as lib_projectSettings from "../lib/projectSettings.js";
import type * as lib_promptQueue from "../lib/promptQueue.js";
import type * as lib_r2 from "../lib/r2.js";
import type * as lib_rateLimits from "../lib/rateLimits.js";
import type * as lib_recordingUploads from "../lib/recordingUploads.js";
import type * as lib_runOutcomes from "../lib/runOutcomes.js";
import type * as lib_runtime from "../lib/runtime.js";
import type * as lib_sandboxBackends from "../lib/sandboxBackends.js";
import type * as lib_sandboxCommandOutput from "../lib/sandboxCommandOutput.js";
import type * as lib_sandboxEnvironment from "../lib/sandboxEnvironment.js";
import type * as lib_sandboxEnvironmentUpdates from "../lib/sandboxEnvironmentUpdates.js";
import type * as lib_sandboxIdentity from "../lib/sandboxIdentity.js";
import type * as lib_sandboxKeys from "../lib/sandboxKeys.js";
import type * as lib_sandboxOwner from "../lib/sandboxOwner.js";
import type * as lib_sandboxPreviews from "../lib/sandboxPreviews.js";
import type * as lib_sandboxRelayTicket from "../lib/sandboxRelayTicket.js";
import type * as lib_sandboxStatus from "../lib/sandboxStatus.js";
import type * as lib_screenshotArtifacts from "../lib/screenshotArtifacts.js";
import type * as lib_serverIdentity from "../lib/serverIdentity.js";
import type * as lib_subagent from "../lib/subagent.js";
import type * as lib_threadFork from "../lib/threadFork.js";
import type * as lib_threadGitActions from "../lib/threadGitActions.js";
import type * as lib_threadListRow from "../lib/threadListRow.js";
import type * as lib_threadMachine from "../lib/threadMachine.js";
import type * as lib_threadPullRequests from "../lib/threadPullRequests.js";
import type * as lib_threadWait from "../lib/threadWait.js";
import type * as lib_threadWorkspaces from "../lib/threadWorkspaces.js";
import type * as lib_threadWorktree from "../lib/threadWorktree.js";
import type * as lib_uploads from "../lib/uploads.js";
import type * as lib_userPreferences from "../lib/userPreferences.js";
import type * as lib_userSettings from "../lib/userSettings.js";
import type * as lib_wallpapers from "../lib/wallpapers.js";
import type * as messages from "../messages.js";
import type * as pilots from "../pilots.js";
import type * as projectActions from "../projectActions.js";
import type * as projects from "../projects.js";
import type * as promptQueue from "../promptQueue.js";
import type * as pushDevices from "../pushDevices.js";
import type * as rateLimits from "../rateLimits.js";
import type * as recordingArtifactActions from "../recordingArtifactActions.js";
import type * as recordingArtifacts from "../recordingArtifacts.js";
import type * as runOutcomes from "../runOutcomes.js";
import type * as sandboxKeyActions from "../sandboxKeyActions.js";
import type * as sandboxKeys from "../sandboxKeys.js";
import type * as sandboxRelay from "../sandboxRelay.js";
import type * as subagents from "../subagents.js";
import type * as threadMachineActions from "../threadMachineActions.js";
import type * as threadPullRequests from "../threadPullRequests.js";
import type * as threads from "../threads.js";
import type * as uploads from "../uploads.js";
import type * as userSettings from "../userSettings.js";
import type * as waits from "../waits.js";
import type * as wallpapers from "../wallpapers.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accountDeletion: typeof accountDeletion;
  accountDeletionActions: typeof accountDeletionActions;
  agentMetrics: typeof agentMetrics;
  automations: typeof automations;
  autopilot: typeof autopilot;
  boatAccounts: typeof boatAccounts;
  crons: typeof crons;
  drive: typeof drive;
  http: typeof http;
  imageUploads: typeof imageUploads;
  inputRequests: typeof inputRequests;
  "lib/accountDeletion": typeof lib_accountDeletion;
  "lib/action": typeof lib_action;
  "lib/agentMetrics": typeof lib_agentMetrics;
  "lib/agentModels": typeof lib_agentModels;
  "lib/agentPersistence": typeof lib_agentPersistence;
  "lib/agentRun": typeof lib_agentRun;
  "lib/alerts": typeof lib_alerts;
  "lib/assistantPieces": typeof lib_assistantPieces;
  "lib/auth": typeof lib_auth;
  "lib/automation": typeof lib_automation;
  "lib/autopilot": typeof lib_autopilot;
  "lib/boatAccount": typeof lib_boatAccount;
  "lib/boatOAuth": typeof lib_boatOAuth;
  "lib/cascadeDelete": typeof lib_cascadeDelete;
  "lib/drive": typeof lib_drive;
  "lib/driveValidators": typeof lib_driveValidators;
  "lib/environmentCipher": typeof lib_environmentCipher;
  "lib/errors": typeof lib_errors;
  "lib/functions": typeof lib_functions;
  "lib/gitStatus": typeof lib_gitStatus;
  "lib/gitWorkflow": typeof lib_gitWorkflow;
  "lib/githubPullRequest": typeof lib_githubPullRequest;
  "lib/inputRequest": typeof lib_inputRequest;
  "lib/messageTexts": typeof lib_messageTexts;
  "lib/modelScorecard": typeof lib_modelScorecard;
  "lib/newThread": typeof lib_newThread;
  "lib/nodeRuntime": typeof lib_nodeRuntime;
  "lib/pilot": typeof lib_pilot;
  "lib/projectListRow": typeof lib_projectListRow;
  "lib/projectRecency": typeof lib_projectRecency;
  "lib/projectSandbox": typeof lib_projectSandbox;
  "lib/projectSettings": typeof lib_projectSettings;
  "lib/promptQueue": typeof lib_promptQueue;
  "lib/r2": typeof lib_r2;
  "lib/rateLimits": typeof lib_rateLimits;
  "lib/recordingUploads": typeof lib_recordingUploads;
  "lib/runOutcomes": typeof lib_runOutcomes;
  "lib/runtime": typeof lib_runtime;
  "lib/sandboxBackends": typeof lib_sandboxBackends;
  "lib/sandboxCommandOutput": typeof lib_sandboxCommandOutput;
  "lib/sandboxEnvironment": typeof lib_sandboxEnvironment;
  "lib/sandboxEnvironmentUpdates": typeof lib_sandboxEnvironmentUpdates;
  "lib/sandboxIdentity": typeof lib_sandboxIdentity;
  "lib/sandboxKeys": typeof lib_sandboxKeys;
  "lib/sandboxOwner": typeof lib_sandboxOwner;
  "lib/sandboxPreviews": typeof lib_sandboxPreviews;
  "lib/sandboxRelayTicket": typeof lib_sandboxRelayTicket;
  "lib/sandboxStatus": typeof lib_sandboxStatus;
  "lib/screenshotArtifacts": typeof lib_screenshotArtifacts;
  "lib/serverIdentity": typeof lib_serverIdentity;
  "lib/subagent": typeof lib_subagent;
  "lib/threadFork": typeof lib_threadFork;
  "lib/threadGitActions": typeof lib_threadGitActions;
  "lib/threadListRow": typeof lib_threadListRow;
  "lib/threadMachine": typeof lib_threadMachine;
  "lib/threadPullRequests": typeof lib_threadPullRequests;
  "lib/threadWait": typeof lib_threadWait;
  "lib/threadWorkspaces": typeof lib_threadWorkspaces;
  "lib/threadWorktree": typeof lib_threadWorktree;
  "lib/uploads": typeof lib_uploads;
  "lib/userPreferences": typeof lib_userPreferences;
  "lib/userSettings": typeof lib_userSettings;
  "lib/wallpapers": typeof lib_wallpapers;
  messages: typeof messages;
  pilots: typeof pilots;
  projectActions: typeof projectActions;
  projects: typeof projects;
  promptQueue: typeof promptQueue;
  pushDevices: typeof pushDevices;
  rateLimits: typeof rateLimits;
  recordingArtifactActions: typeof recordingArtifactActions;
  recordingArtifacts: typeof recordingArtifacts;
  runOutcomes: typeof runOutcomes;
  sandboxKeyActions: typeof sandboxKeyActions;
  sandboxKeys: typeof sandboxKeys;
  sandboxRelay: typeof sandboxRelay;
  subagents: typeof subagents;
  threadMachineActions: typeof threadMachineActions;
  threadPullRequests: typeof threadPullRequests;
  threads: typeof threads;
  uploads: typeof uploads;
  userSettings: typeof userSettings;
  waits: typeof waits;
  wallpapers: typeof wallpapers;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  r2: import("@convex-dev/r2/_generated/component.js").ComponentApi<"r2">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
