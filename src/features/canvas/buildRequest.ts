export type BuildTarget = "codesys" | "solidworks";

/**
 * What to paste into Claude to build from a page. The steps themselves come from the MCP
 * tool (crates/providence-core/src/mcp/build.rs), so they live in one place.
 */
export function buildRequest(target: BuildTarget, title: string, pageId: string): string {
  const what = target === "codesys" ? "Write a CODESYS program" : "Model a SolidWorks part";
  return `${what} from my PROVIDENCE page "${title || "Untitled"}": call get_build_context with page ${pageId} and target ${target}, and follow its steps.`;
}
