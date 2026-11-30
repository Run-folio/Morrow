import { createHash } from "node:crypto";
import { itineraryTransportAgenda, type ItineraryTransportAgendaLeg } from "../itinerary-transport-agenda.ts";
import { canonicalTransportPlanningDepartureDate, isPassengerServiceLeg, markTransportLegBooked } from "../transport-booking.ts";
import { parseIsoDate } from "../trip-lifecycle.ts";
import type { EasyTTrip, TripBooking, TripLeg } from "../trip.ts";

type MobileMarkMode = "flight" | "train" | "ferry" | "road";
export type MobileTransportMarkScope = { legId: string; mode: MobileMarkMode; fromEndpointId: string; toEndpointId: string; departureDate: string };
export type MobileTransportMarkInput = MobileTransportMarkScope & { operationId: string; expectedRevision: string };
export type MobileTransportMarkReceipt = { operationId: string; intentDigest: string; bookingId: string; effectDigest: string };
export type MobileTransportMarkConflict = "leg-changed" | "revision-changed" | "schema-changed" | "trip-archived" | "existing-booking-conflict" | "operation-conflict" | "superseded";
export type MobileTransportMarkResult =
  | { outcome: "marked" | "already-saved"; operationId: string; trip: EasyTTrip; bookingId: string }
  | { outcome: "not-found" } | { outcome: "conflict"; reason: MobileTransportMarkConflict };

const fail = (reason: MobileTransportMarkConflict) => ({outcome:"conflict" as const,reason});
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const revision = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const approvedKeys = new Set(["operationId","expectedRevision","legId","mode","fromEndpointId","toEndpointId","departureDate"]);
const identifier = (value:unknown):value is string => typeof value === "string" && value.length <= 240 && Boolean(value.trim()) && value.trim() === value
  && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value);
const modeAllowed = (value:unknown):value is MobileMarkMode => value === "flight" || value === "train" || value === "ferry" || value === "road";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value),"utf8").digest("hex");

export function readMobileTransportMarkInput(raw: unknown): MobileTransportMarkInput | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== approvedKeys.size
    || Object.keys(raw).some((key) => !approvedKeys.has(key))) return null;
  const { operationId,expectedRevision,legId,mode,fromEndpointId,toEndpointId,departureDate } = raw as Record<string,unknown>;
  if (typeof operationId !== "string" || operationId.length !== 36 || !uuidV4.test(operationId)
    || typeof expectedRevision !== "string" || revision.exec(expectedRevision)?.[0] !== expectedRevision
    || !parseIsoDate(expectedRevision.slice(0,10)) || !Number.isFinite(Date.parse(expectedRevision))
    || !identifier(legId) || !identifier(fromEndpointId) || !identifier(toEndpointId) || fromEndpointId === toEndpointId || !modeAllowed(mode)
    || typeof departureDate !== "string" || departureDate.length !== 10 || !parseIsoDate(departureDate)) return null;
  return { operationId,expectedRevision,legId,mode,fromEndpointId,toEndpointId,departureDate };
}

export async function readMobileTransportMarkRequest(request: Request): Promise<MobileTransportMarkInput | "too-large" | null> {
  const cap = 4096, announced = request.headers.get("content-length");
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return null;
  if (announced !== null && (!/^\d+$/.test(announced) || Number(announced) > cap)) return "too-large";
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8",{fatal:true});
  let json = "", bytes = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > cap) { await reader.cancel().catch(() => undefined); return "too-large"; }
      json += decoder.decode(value,{stream:true});
    }
    return readMobileTransportMarkInput(JSON.parse(json + decoder.decode()));
  } catch { return null; }
  finally { reader.releaseLock(); }
}

const publicRoad = (leg: TripLeg) => {
  const namesPublic = (provider: string|null|undefined) => /\b(bus|coach|shuttle)\b/i.test(provider ?? "")
    && !/\b(private|own[ -]?car|driv(?:e|ing)|taxi|rental)\b/i.test(provider ?? "");
  if (leg.segments?.length) {
    const routes = leg.segments.filter((segment) => segment.mode !== "walk");
    return routes.length > 0 && routes.every((segment) => segment.mode === "road" && namesPublic(segment.provider));
  }
  return namesPublic(leg.provider);
};

function exactScope(trip: EasyTTrip,item:ItineraryTransportAgendaLeg): MobileTransportMarkScope | null {
  const source = trip.legs.filter(({id}) => id === item.leg.id);
  const {leg,from,to} = item;
  if (source.length !== 1 || !identifier(leg.id) || !identifier(from.id) || !identifier(to.id) || from.id === to.id
    || !modeAllowed(leg.mode) || source[0]?.mode !== leg.mode || !isPassengerServiceLeg(source[0]) || !isPassengerServiceLeg(leg)
    || (leg.mode === "road" && (!publicRoad(leg) || !publicRoad(source[0])))) return null;
  const departureDate = canonicalTransportPlanningDepartureDate(trip,source[0],item);
  return departureDate ? {legId:leg.id,mode:leg.mode,fromEndpointId:from.id,toEndpointId:to.id,departureDate} : null;
}

/** Do not add a native marker where it could shadow a retained import, record,
 * changed binding or an unassigned legacy record of unknown ownership. */
function protectedRecord(
  trip: EasyTTrip, item: ItineraryTransportAgendaLeg, agenda: readonly ItineraryTransportAgendaLeg[], ignore?: TripBooking,
) {
  if ([item.booking,item.manualBooking,item.bookingMismatch].some((booking) => booking && booking !== ignore)) return true;
  return (trip.brief.bookings ?? []).some((booking) => {
    if (booking === ignore) return false;
    if (booking.id === `transport-${item.leg.id}`) return true;
    if (booking.type !== "transport") return false;
    if (booking.transportLegBinding) {
      const binding = booking.transportLegBinding;
      if (binding.legId === item.leg.id) return true;
      const other = agenda.filter((candidate) => candidate.leg.id === binding.legId);
      // A dormant binding to the same pair may be the old ID of this leg.
      return other.length !== 1 && binding.fromEndpointId === item.from.id && binding.toEndpointId === item.to.id;
    }
    const matching = agenda.filter(({ leg }) => booking.id === leg.id || booking.id === `transport-${leg.id}`
      || leg.routeMetadata.importedBookingId === booking.id);
    return matching.length !== 1 || matching[0]?.leg.id === item.leg.id;
  });
}

export function mobileTransportMarkScope(
  trip: EasyTTrip, item: ItineraryTransportAgendaLeg, agenda: readonly ItineraryTransportAgendaLeg[] = itineraryTransportAgenda(trip),
): MobileTransportMarkScope | null {
  if (trip.status === "archived" || protectedRecord(trip,item,agenda)) return null;
  return exactScope(trip,item);
}

const matches = (scope: MobileTransportMarkScope, input: MobileTransportMarkInput) =>
  scope.legId === input.legId && scope.mode === input.mode && scope.fromEndpointId === input.fromEndpointId
  && scope.toEndpointId === input.toEndpointId && scope.departureDate === input.departureDate;
export const mobileTransportMarkIntentDigest = (input:MobileTransportMarkInput) => digest(["morrovia.native-transport-mark.intent.v1",input.operationId,input.expectedRevision,
  input.legId,input.mode,input.fromEndpointId,input.toEndpointId,input.departureDate]);

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .filter(([,v]) => v !== undefined).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key,child]) => [key,ordered(child)]));
  return value;
}
const effect = (booking: TripBooking) => digest(["morrovia.native-transport-mark.effect.v1",ordered(booking)]);

export function prepareMobileTransportMark(trip: EasyTTrip,input: MobileTransportMarkInput):
  { outcome:"ready"; trip:EasyTTrip; booking:TripBooking; effectDigest:string } | ReturnType<typeof fail> {
  if (!readMobileTransportMarkInput(input)) return fail("operation-conflict");
  if (trip.status === "archived") return fail("trip-archived");
  if (trip.updatedAt !== input.expectedRevision) return fail("revision-changed");
  const agenda = itineraryTransportAgenda(trip);
  const items = agenda.filter(({leg}) => leg.id === input.legId), item = items[0];
  const scope = items.length === 1 && item ? exactScope(trip,item) : null;
  if (!scope || !item || !matches(scope,input)) return fail("leg-changed");
  if (protectedRecord(trip,item,agenda)) return fail("existing-booking-conflict");
  const prior = trip.brief.bookings ?? [];
  const selected = markTransportLegBooked(trip,input.legId);
  const bookings = selected.brief.bookings ?? [];
  if (bookings.length !== prior.length+1 || prior.some((booking,index)=>booking !== bookings[index])) return fail("existing-booking-conflict");
  const added = bookings.at(-1);
  if (!added || added.id !== `transport-${input.legId}` || added.type !== "transport" || added.travellerMarkedBooked !== true
    || added.confirmation !== null || added.date !== null || added.url !== null || added.transportLegBinding?.mode !== input.mode
    || added.transportLegBinding.fromEndpointId !== input.fromEndpointId || added.transportLegBinding.toEndpointId !== input.toEndpointId) return fail("leg-changed");
  const booking: TripBooking = { ...added,mobileTransportMarkOperationId:input.operationId,mobileTransportDepartureDate:input.departureDate };
  return {outcome:"ready",booking,effectDigest:effect(booking),trip:{...selected,brief:{...selected.brief,bookings:[...prior,booking]}}};
}

export function replayMobileTransportMark(trip: EasyTTrip,input: MobileTransportMarkInput,receipt: MobileTransportMarkReceipt): MobileTransportMarkResult {
  if (!readMobileTransportMarkInput(input) || receipt.operationId !== input.operationId || receipt.intentDigest !== mobileTransportMarkIntentDigest(input)) return fail("operation-conflict");
  const agenda = itineraryTransportAgenda(trip);
  const items = agenda.filter(({leg}) => leg.id === input.legId), item = items[0];
  const scope = items.length === 1 && item ? exactScope(trip,item) : null;
  if (!scope || !item || !matches(scope,input)) return fail("leg-changed");
  const matchesId = (trip.brief.bookings ?? []).filter(({id}) => id === receipt.bookingId);
  const booking = matchesId[0];
  if (matchesId.length !== 1 || !booking || item.manualBooking !== booking || booking.mobileTransportMarkOperationId !== receipt.operationId
    || booking.mobileTransportDepartureDate !== input.departureDate || booking.travellerMarkedBooked !== true || effect(booking) !== receipt.effectDigest
    || protectedRecord(trip,item,agenda,booking)) return fail("superseded");
  return {outcome:"already-saved",operationId:receipt.operationId,trip,bookingId:booking.id};
}

export function withoutMobileTransportMarkReceipts(trip:EasyTTrip):EasyTTrip {
  if (!(trip.brief.bookings ?? []).some((booking) => booking.mobileTransportMarkOperationId !== undefined)) return trip;
  return { ...trip,brief:{ ...trip.brief,bookings:trip.brief.bookings?.map((row) => {
    const {mobileTransportMarkOperationId:_operation,...booking}=row;
    return booking;
  }) } };
}
