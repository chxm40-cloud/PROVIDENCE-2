/**
 * What a tag's name and register say about it: whether it can be written at all, whether
 * it's a yes/no signal, and whether it sounds like an e-stop or shutdown. Over OPC UA the
 * stored type is always float32, so the PLC's own naming (xStart, rTemperature) decides.
 */
import type { DeviceData, Tag } from "./store";

/** The variable's own path as the PLC spells it, e.g. [..., "GVL_HMI", "xStart"]. */
export const symbolPath = (t: Pick<Tag, "nodeId">) => (t.nodeId ?? "").replace(/^.*[|=]/, "").split(".");

const areaMatters = (d: Pick<DeviceData, "protocol" | "format">) => d.protocol === "modbus" || (d.protocol === "serial" && d.format === "rtu");

/** Input registers and discrete inputs can't be written. */
export const canWrite = (d: Pick<DeviceData, "protocol" | "format">, t: Tag) => !(areaMatters(d) && (t.area === "input" || t.area === "discrete"));

const isBool = (d: Pick<DeviceData, "protocol" | "format">, t: Tag) =>
  t.type === "bool" || (areaMatters(d) && t.area === "coil") || [symbolPath(t).at(-1) ?? "", t.name].some((n) => /^[xb][A-Z]/.test(n));

/** A writable number that is missing its lowest or highest allowed value. */
export const lacksLimits = (d: Pick<DeviceData, "protocol" | "format">, t: Tag) =>
  !!t.writable && canWrite(d, t) && !isBool(d, t) && (t.writeMin === undefined || t.writeMax === undefined);

/** "xEStopReq" → "x e stop req", so "ValveStop" isn't taken for an e-stop. */
const words = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .toLowerCase();
/** The optional x or b is the IEC prefix in a name typed in lower case: "xestop". */
const CRITICAL = /\b[xb]?(e ?stop|emergency|emcy|esd\b|shut ?down|nood ?stop|nood ?uit)/;

export const soundsCritical = (t: Pick<Tag, "name" | "nodeId">) => CRITICAL.test(words(symbolPath(t).at(-1) ?? "")) || CRITICAL.test(words(t.name));

/** Writes to this tag always ask first, whatever the lock and the block say. */
export const isCritical = (t: Pick<Tag, "name" | "nodeId" | "critical">) => t.critical ?? soundsCritical(t);
