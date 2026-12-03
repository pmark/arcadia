import { createSuccess, type CommandSuccess } from "../cli/response.js";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { listGenerations } from "../coordinator/generations.js";
import { withReadOnlyDatabase } from "../db/connection.js";
import { listProjects } from "../db/repositories.js";
import { listActiveAgentSessions, MANAGED_SESSION_TMUX_PREFIX } from "../sessions/index.js";

export function runSessionTerminalInventoryCommand(options: { workspace: string }): CommandSuccess<{ names: string[] }> {
  const { workspacePath } = resolveReadyWorkspace(options.workspace);
  const names = withReadOnlyDatabase(workspacePath, (db) => {
    const agents = listActiveAgentSessions(db).map((session) => session.tmux_session_name);
    const coordinators = listProjects(db).flatMap(({ slug }) =>
      ["rowan", "signal"].flatMap((role) => listGenerations(db, slug, role).flatMap((generation) =>
        generation.tmuxName && generation.status !== "failed" ? [generation.tmuxName] : [])));
    return [...new Set([...agents, ...coordinators])].filter((name) => name.startsWith(MANAGED_SESSION_TMUX_PREFIX)).sort();
  });
  return createSuccess({ command: "session.terminal-inventory", workspace: workspacePath, data: { names } });
}
