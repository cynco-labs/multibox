export const MULTIBOX_PROJECT_LABEL = "multibox-project-id";

export function kaelSandboxLabels(projectId: string) {
  return {
    [MULTIBOX_PROJECT_LABEL]: projectId,
  };
}
