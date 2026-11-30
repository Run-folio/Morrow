import type { EasyTTrip, PersonalPlan } from "./trip.ts";
import { parseIsoDate } from "./trip-lifecycle.ts";

export const personalPlanLimit = 250;
export const personalPlanBodyLimit = 8 * 1024;
export type PersonalPlanCreate = { expectedRevision: string; plan: PersonalPlan };
export type PersonalPlanEdit = PersonalPlanCreate & { operationId: string };

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const localClock = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const revisionPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const keys = ["id", "dayId", "stopId", "date", "title", "startsAt", "location", "notes"] as const;
const textControl = /[\u0000-\u001f\u007f-\u009f]/;
const loneSurrogate = /[\ud800-\udfff]/u;
const noteControl = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const field = (value: unknown, limit: number, control = textControl) =>
  typeof value === "string" && value.length <= limit && !control.test(value) && !loneSurrogate.test(value) ? value : null;

function normalizeRecord(value: Record<string, unknown>): PersonalPlan | null {
  const { id, date, startsAt } = value;
  const dayId = field(value.dayId, 240), stopId = field(value.stopId, 240);
  const title = field(value.title, 160)?.trim();
  const location = field(value.location === undefined ? "" : value.location, 240)?.trim();
  const notes = field(value.notes === undefined ? "" : value.notes, 1000, noteControl)?.replace(/\r\n?/g, "\n").trim();
  if (!validUuid(id) || !dayId || dayId.trim() !== dayId || !stopId || stopId.trim() !== stopId
    || typeof date !== "string" || date.length !== 10 || !parseIsoDate(date)
    || typeof startsAt !== "string" || startsAt.length !== 5 || !localClock.test(startsAt)
    || !title || location === undefined || notes === undefined) return null;
  return { id: id.toLowerCase(), dayId, stopId, date, title, startsAt, location, notes };
}

const validUuid = (value: unknown): value is string => typeof value === "string" && value.length === 36 && uuid.test(value);

export function readPersonalPlanCreate(value: unknown): PersonalPlanCreate | null {
  if (!object(value) || Object.keys(value).some((key) => key !== "expectedRevision" && !keys.some((allowed) => allowed === key))) return null;
  const expectedRevision = value.expectedRevision;
  if (typeof expectedRevision !== "string" || revisionPattern.exec(expectedRevision)?.[0] !== expectedRevision
    || !parseIsoDate(expectedRevision.slice(0, 10)) || !Number.isFinite(Date.parse(expectedRevision))) return null;
  const plan = normalizeRecord(value);
  return plan ? { expectedRevision, plan } : null;
}

export function readPersonalPlanEdit(value: unknown, id: string): PersonalPlanEdit | null {
  if (!object(value) || Object.hasOwn(value, "id") || !validUuid(value.operationId)) return null;
  const { operationId, ...fields } = value;
  const input = readPersonalPlanCreate({ ...fields, id });
  return input ? { ...input, operationId: operationId.toLowerCase() } : null;
}

export function isPersonalPlanList(value: unknown): value is PersonalPlan[] {
  if (!Array.isArray(value) || value.length > personalPlanLimit) return false;
  const seen = new Set<string>();
  return value.every((item) => {
    if (!object(item) || Object.keys(item).length !== keys.length) return false;
    const canonical = normalizeRecord(item);
    if (!canonical || seen.has(canonical.id) || !keys.every((key) => canonical[key] === item[key])) return false;
    seen.add(canonical.id);
    return true;
  });
}

export function withoutPersonalPlans(trip: EasyTTrip): EasyTTrip {
  if (!Object.hasOwn(trip.brief, "personalPlans")) return trip;
  const { personalPlans: _serverOwned, ...brief } = trip.brief;
  return { ...trip, brief };
}

export function personalPlanDayIsCurrent(trip: EasyTTrip, plan: Pick<PersonalPlan, "dayId" | "stopId" | "date">): boolean {
  if (!parseIsoDate(trip.startDate) || !parseIsoDate(trip.endDate) || !parseIsoDate(plan.date)
    || plan.date < trip.startDate || plan.date > trip.endDate || !trip.stops.some(({ id }) => id === plan.stopId)) return false;
  const dayNumber = (Date.parse(plan.date + "T00:00:00Z") - Date.parse(trip.startDate + "T00:00:00Z")) / 86_400_000 + 1;
  const candidates = trip.planItems.filter(({ id }) => id === plan.dayId);
  return candidates.length === 1 && candidates[0]?.stopId === plan.stopId && candidates[0].date === plan.date && candidates[0].dayNumber === dayNumber;
}

export type PersonalPlanDecision = "create" | "already-saved" | "id-conflict" | "revision-changed" | "day-changed" | "plan-limit" | "trip-archived";
export function personalPlanDecision(trip: EasyTTrip, input: PersonalPlanCreate): PersonalPlanDecision {
  const { plan, expectedRevision } = input;
  const saved = trip.brief.personalPlans?.find(({ id }) => id === plan.id);
  if (saved && !keys.every((key) => saved[key] === plan[key])) return "id-conflict";
  if (!saved && trip.updatedAt !== expectedRevision) return "revision-changed";
  if (!personalPlanDayIsCurrent(trip, plan)) return "day-changed";
  if (saved) return "already-saved";
  if (trip.status === "archived") return "trip-archived";
  return (trip.brief.personalPlans?.length ?? 0) >= personalPlanLimit ? "plan-limit" : "create";
}

export type PersonalPlanEditDecision = "update" | "already-saved" | "not-found" | "revision-changed" | "day-changed"
  | "operation-conflict" | "superseded" | "trip-archived" | "no-changes";
export function personalPlanEditDecision(
  trip: EasyTTrip, input: PersonalPlanEdit, receipt?: { matches: boolean; superseded: boolean },
): PersonalPlanEditDecision {
  if (receipt && !receipt.matches) return "operation-conflict";
  const saved = trip.brief.personalPlans?.find(({ id }) => id === input.plan.id);
  if (!saved) return "not-found";
  if (saved.dayId !== input.plan.dayId || saved.stopId !== input.plan.stopId || saved.date !== input.plan.date
    || !personalPlanDayIsCurrent(trip, saved)) return "day-changed";
  const exact = keys.every((key) => saved[key] === input.plan[key]);
  if (receipt) return exact && !receipt.superseded ? "already-saved" : "superseded";
  if (trip.updatedAt !== input.expectedRevision) return "revision-changed";
  if (trip.status === "archived") return "trip-archived";
  return exact ? "no-changes" : "update";
}

/** Limit UTF-8 bytes before parsing, including for a streamed request without Content-Length. */
async function readBoundedPersonalPlanBody<T>(request: Request, parse: (value: unknown) => T | null): Promise<T | "too-large" | null> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return null;
  const announced = request.headers.get("content-length");
  if (announced !== null && (!/^\d+$/.test(announced) || Number(announced) > personalPlanBodyLimit)) return "too-large";
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > personalPlanBodyLimit) {
        await reader.cancel().catch(() => undefined);
        return "too-large";
      }
      json += decoder.decode(value, { stream: true });
    }
    return parse(JSON.parse(json + decoder.decode()));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function readPersonalPlanBody(request: Request) {
  return readBoundedPersonalPlanBody(request, readPersonalPlanCreate);
}

export function readPersonalPlanEditBody(request: Request, id: string) {
  return readBoundedPersonalPlanBody(request, (value) => readPersonalPlanEdit(value, id));
}
