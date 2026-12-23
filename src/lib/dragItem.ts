/** Dragging a card between groups: the item's id, and the group it was picked up from (it can be in several). */
import type { DragEvent } from "react";

/** One type per kind of item, so a page can't land among the dashboards. The board's cards use "page" too. */
const TYPE = { page: "application/x-providence-page", dashboard: "application/x-providence-dashboard" };
const FROM = "application/x-providence-group";
export type DragKind = keyof typeof TYPE;

/** Props that make an element draggable; none when `from` is undefined. */
export const dragItem = (kind: DragKind, id: string, from: string | undefined) =>
  from === undefined
    ? {}
    : {
        draggable: true,
        onDragStart: (e: DragEvent) => {
          e.dataTransfer.setData(TYPE[kind], id);
          e.dataTransfer.setData(FROM, from);
          e.dataTransfer.effectAllowed = "move";
        },
      };

export const carries = (e: DragEvent, kind: DragKind) => e.dataTransfer.types.includes(TYPE[kind]) && e.dataTransfer.types.includes(FROM);
export const dropped = (e: DragEvent, kind: DragKind) => ({ id: e.dataTransfer.getData(TYPE[kind]), from: e.dataTransfer.getData(FROM) });
