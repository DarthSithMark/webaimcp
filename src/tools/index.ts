import type { AnyTool } from "../core/tool";
import { createBoardTools } from "./board/tools";
import { deviceReportTool } from "./device";
import type { BoardStore } from "./board/store";

export function createLocalTools(store: BoardStore): AnyTool[] {
  return [...createBoardTools(store), deviceReportTool];
}
