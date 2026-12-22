/**
 * Workspace mode navigation — single language for Overview · Understanding · Work · Ask
 * (and Browse | Create | Import). Uses the same Attio segment track as Opportunity.
 */

import {
  ATTIO_SEGMENT_ITEM,
  ATTIO_SEGMENT_TRACK,
} from "@/lib/attio-workspace-surfaces";

export const WORKSPACE_MODE_NAV = ATTIO_SEGMENT_TRACK;

export function workspaceModeNavButtonClass(active: boolean): string {
  return `${ATTIO_SEGMENT_ITEM} ${
    active
      ? "bg-card font-semibold text-carbon-blue shadow-xs"
      : "text-carbon-blue/70 hover:bg-card/70 hover:text-carbon-blue"
  }`;
}
