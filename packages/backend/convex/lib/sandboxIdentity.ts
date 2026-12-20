export const MULTIBOX_PROJECT_LABEL = "multibox-project-id";

export function multiboxSandboxLabels(projectId: string) {
  return {
    [MULTIBOX_PROJECT_LABEL]: projectId,
  };
}
