import { createHash } from "node:crypto";
import type { JourneyLocalPlace } from "../local-place.ts";
import { mappedPlacePinId } from "../map-place-itinerary.ts";
import { personalPlanDayIsCurrent } from "../personal-plans.ts";
import { isStayCandidate } from "../stay-workspace.ts";
import { stableStopDateRange } from "../trip-facts.ts";
import { parseIsoDate } from "../trip-lifecycle.ts";
import type { EasyTTrip, PlannerMapPin, TripBooking, TripStop } from "../trip.ts";

export type MobileStayTarget = { expectedRevision: string; stopId: string; checkIn: string; checkOut: string; travellers: number };
export type MobileStayPlan = MobileStayTarget & { operationId: string; intentDigest: string; place: JourneyLocalPlace | null };
type Binding = Omit<MobileStayTarget, "expectedRevision"> & { pinId: string; visitKey: string; placeKey: string };
export type MobilePlannedStay = TripBooking & { type: "stay"; mobileStayOperationId: string; mobileStayBinding: Binding };
export type MobileStayReceipt = { operationId: string; intentDigest: string; stayId: string; pinId: string; effectDigest: string };
export type MobileStayConflict = "operation-conflict" | "revision-changed" | "stay-changed" | "schema-changed" | "selection-expired"
  | "invalid-selection" | "existing-stay-conflict" | "pin-conflict" | "already-planned" | "superseded" | "trip-archived";
export type MobileStayPlanResult =
  | { outcome: "planned" | "already-saved"; operationId: string; trip: EasyTTrip; stay: MobilePlannedStay; pin: PlannerMapPin }
  | { outcome: "not-found" } | { outcome: "conflict"; reason: MobileStayConflict };

const fail = (reason: MobileStayConflict) => ({ outcome: "conflict" as const, reason });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha = /^[0-9a-f]{64}$/;
const digest = (record: unknown) => createHash("sha256").update(JSON.stringify(record)).digest("hex");
const isUuid = (value: unknown): value is string => typeof value === "string" && value.length === 36 && uuid.test(value);
const isDigest = (value: unknown): value is string => typeof value === "string" && value.length === 64 && sha.test(value);
const text = (value:unknown, limit:number) => typeof value === "string" && value.length <= limit
  && value.trim() && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value) ? value.trim() : null;
const keyText = (value:unknown) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLocaleLowerCase() : "";
const nights = (start:string,end:string) => (Date.parse(end+"T00:00:00Z")-Date.parse(start+"T00:00:00Z"))/86_400_000;
const permittedStayKeys = new Set(["id","type","date","title","location","confirmation","url","mobileStayOperationId","mobileStayBinding"]);
const bindingKeys = new Set(["stopId","checkIn","checkOut","travellers","pinId","visitKey","placeKey"]);

export function validMobileStayOperation(input: MobileStayPlan) {
  return isUuid(input.operationId) && isDigest(input.intentDigest);
}

function visitFor(trip: EasyTTrip, target: MobileStayTarget) {
  const stops = trip.stops.filter(({ id }) => id === target.stopId);
  if (stops.length !== 1 || target.travellers !== trip.travellers || !Number.isSafeInteger(target.travellers) || target.travellers < 1
    || !text(target.stopId,190) || !text(target.checkIn,10) || !text(target.checkOut,10)) return null;
  const stop = stops[0]!;
  const range = stableStopDateRange(stop, trip);
  if (!range || range.checkIn !== target.checkIn || range.checkOut !== target.checkOut
    || !Number.isSafeInteger(stop.nights) || !stop.nights || stop.nights < 1 || nights(target.checkIn,target.checkOut) !== stop.nights) return null;
  if (trip.stops.some((other) => {
    if (other.id === stop.id || other.nights === 0) return false;
    const otherRange = stableStopDateRange(other,trip);
    return otherRange && otherRange.checkIn < range.checkOut && range.checkIn < otherRange.checkOut;
  })) return null;

  const arrival = trip.planItems.filter(({ stopId, date }) => stopId === stop.id && date === range.checkIn);
  if (arrival.length !== 1 || !personalPlanDayIsCurrent(trip, { dayId: arrival[0]!.id, stopId: stop.id, date: range.checkIn })) return null;
  const day = arrival[0]!;
  // Map pins are day-number scoped. The anchor must not ambiguously belong to two stops.
  if (trip.planItems.some((item) => item.dayNumber === day.dayNumber && item.id !== day.id)) return null;
  const dayNumbers = new Set(trip.planItems.filter((item) => item.stopId === stop.id && item.date >= range.checkIn && item.date < range.checkOut)
    .map(({ dayNumber }) => dayNumber));
  const visitKey = digest(["morrovia.native-stay-visit.v1",trip.ownerId,trip.id,stop.id,stop.name,stop.country,stop.canonicalPlaceId,
    stop.providerId,stop.longitude,stop.latitude,stop.nights,range.checkIn,range.checkOut,trip.startDate,trip.endDate,target.travellers,day.id,day.dayNumber]);
  return { stop, day, dayNumbers, visitKey };
}
type Visit = NonNullable<ReturnType<typeof visitFor>>;

/** Do not turn an imported, manual, repeated or legacy-assigned reservation into a speculative choice. */
function overlappingLegacyStay(trip: EasyTTrip, stop: TripStop, target: MobileStayTarget, selectedTitle?: string) {
  const name = keyText(stop.name), selected = keyText(selectedTitle);
  const exactOthers = new Set(trip.stops.filter(({ id }) => id !== stop.id).map(({ id }) => `stay-${id}`));
  return (trip.brief.bookings ?? []).some((entry) => {
    if (entry.type !== "stay" || entry.id === `stay-${stop.id}`) return false;
    const dated = Boolean(parseIsoDate(entry.date) && entry.date! < target.checkOut
      && (entry.date! >= target.checkIn || (parseIsoDate(entry.endDate) && entry.endDate! > target.checkIn)));
    if (dated) return true;
    if (exactOthers.has(entry.id)) return false;
    const title = keyText(entry.title), location = keyText(entry.location);
    return Boolean((name && (title.includes(name) || location.includes(name))) || (selected && title === selected));
  });
}

function markedStay(booking: TripBooking, visit: Visit, target: MobileStayTarget): MobilePlannedStay | null {
  if (booking.type !== "stay" || booking.date !== target.checkIn || booking.confirmation !== null || booking.url !== null
    || !text(booking.title,180) || (booking.location !== null && !text(booking.location,240))
    || Object.keys(booking).some((key) => !permittedStayKeys.has(key))) return null;
  const stay = booking as MobilePlannedStay, binding = stay.mobileStayBinding;
  if (!isUuid(stay.mobileStayOperationId) || !binding || typeof binding !== "object" || Object.keys(binding).length !== bindingKeys.size
    || Object.keys(binding).some((key) => !bindingKeys.has(key)) || !isDigest(binding.placeKey) || binding.visitKey !== visit.visitKey
    || binding.stopId !== target.stopId || binding.checkIn !== target.checkIn || binding.checkOut !== target.checkOut
    || binding.travellers !== target.travellers || !text(binding.pinId,300)) return null;
  return stay;
}

type Current = { outcome:"ready"; visit:Visit; prior: { stay:MobilePlannedStay; pin:PlannerMapPin } | null };
function eligible(trip: EasyTTrip, target: MobileStayTarget, replay = false): Current | ReturnType<typeof fail> {
  if (!replay && trip.status === "archived") return fail("trip-archived");
  if (!replay && trip.updatedAt !== target.expectedRevision) return fail("revision-changed");
  const visit = visitFor(trip,target);
  if (!visit) return fail("stay-changed");
  if (overlappingLegacyStay(trip,visit.stop,target)) return fail("existing-stay-conflict");
  const exact = (trip.brief.bookings ?? []).filter(({ id }) => id === `stay-${target.stopId}`);
  if (exact.length > 1) return fail("existing-stay-conflict");
  const found = exact[0];
  const pins = trip.brief.mapPins ?? [];
  const scoped = pins.filter((pin) => pin.category === "stay" && visit.dayNumbers.has(pin.dayNumber));
  if (!found) return scoped.length ? fail("pin-conflict") : { outcome:"ready",visit,prior:null };
  const stay = markedStay(found,visit,target);
  if (!stay) return fail("existing-stay-conflict");
  const byId = pins.filter(({ id }) => id === stay.mobileStayBinding.pinId);
  const pinned = byId[0];
  if (scoped.length !== 1 || byId.length !== 1 || !pinned || pinned !== scoped[0] || pinned.dayNumber !== visit.day.dayNumber
    || pinned.title !== stay.title || !Number.isFinite(pinned.longitude) || Math.abs(pinned.longitude)>180
    || !Number.isFinite(pinned.latitude) || Math.abs(pinned.latitude)>90) return fail("pin-conflict");
  return { outcome:"ready",visit,prior:{ stay,pin:pinned } };
}

export function canPlanMobileStay(trip: EasyTTrip, target: MobileStayTarget) {
  return eligible(trip,target).outcome === "ready";
}

const effect = (stay: MobilePlannedStay, pin: PlannerMapPin) => digest(["morrovia.native-stay-effect.v1",
  stay.id,stay.title,stay.location,stay.date,stay.mobileStayOperationId,stay.mobileStayBinding.visitKey,stay.mobileStayBinding.placeKey,
  pin.id,pin.category,pin.dayNumber,pin.title,pin.longitude,pin.latitude]);

export function prepareMobileStay(trip: EasyTTrip, input: MobileStayPlan, previous?: MobileStayReceipt | null):
  { outcome:"ready"; trip:EasyTTrip; stay:MobilePlannedStay; pin:PlannerMapPin; effectDigest:string } | ReturnType<typeof fail> {
  if (!validMobileStayOperation(input)) return fail("operation-conflict");
  const state = eligible(trip,input);
  if (state.outcome !== "ready") return state;
  if (!input.place) return fail("selection-expired");
  const { place } = input, { visit,prior } = state;
  // The mobile proof can provide an OSM stay without an outbound map link.
  // Validate the consumed planning facts rather than requiring a web link.
  if (!text(place.id,190) || place.id.trim() !== place.id || !text(place.name,180) || !Array.isArray(place.coordinates)
    || place.coordinates.length !== 2 || !place.coordinates.every(Number.isFinite) || Math.abs(place.coordinates[0]) > 180
    || Math.abs(place.coordinates[1]) > 90 || !(place.category === "stay" || isStayCandidate(place))
    || place.provider !== "openstreetmap" || place.commercialProvider !== undefined) {
    return fail("invalid-selection");
  }
  const title = place.name.trim().replace(/\s+/g," "), location = text(place.address,240);
  if (overlappingLegacyStay(trip,visit.stop,input,title)) return fail("existing-stay-conflict");
  if (prior && (!previous || previous.operationId !== prior.stay.mobileStayOperationId || previous.stayId !== prior.stay.id
    || previous.pinId !== prior.pin.id || previous.effectDigest !== effect(prior.stay,prior.pin))) return fail("existing-stay-conflict");

  const placeKey = digest(["morrovia.native-stay-place.v1",place.provider,place.id]);
  const pinId = mappedPlacePinId(visit.day.dayNumber,"stay",place);
  if ((trip.brief.mapPins ?? []).some((pin) => pin.id === pinId && pin !== prior?.pin)
    || (prior?.pin.id === pinId && prior.stay.mobileStayBinding.placeKey !== placeKey)) return fail("pin-conflict");
  if (prior?.pin.id === pinId && prior.stay.title === title && prior.stay.location === location
    && prior.pin.longitude === place.coordinates[0] && prior.pin.latitude === place.coordinates[1]) return fail("already-planned");

  const stay: MobilePlannedStay = { id:`stay-${input.stopId}`,type:"stay",title,date:input.checkIn,confirmation:null,url:null,location,
    mobileStayOperationId:input.operationId,mobileStayBinding:{stopId:input.stopId,checkIn:input.checkIn,checkOut:input.checkOut,
      travellers:input.travellers,pinId,visitKey:visit.visitKey,placeKey} };
  const pin: PlannerMapPin = {id:pinId,title,category:"stay",dayNumber:visit.day.dayNumber,longitude:place.coordinates[0],latitude:place.coordinates[1]};
  return { outcome:"ready", stay,pin,effectDigest:effect(stay,pin),trip:{...trip,brief:{...trip.brief,
    bookings:[...(trip.brief.bookings ?? []).filter((row)=>row !== prior?.stay),stay],
    mapPins:[...(trip.brief.mapPins ?? []).filter((row)=>row !== prior?.pin),pin] }} };
}

export function replayMobileStay(trip: EasyTTrip, input: MobileStayPlan, receipt: MobileStayReceipt): MobileStayPlanResult {
  if (!validMobileStayOperation(input) || receipt.operationId !== input.operationId || receipt.intentDigest !== input.intentDigest) return fail("operation-conflict");
  const state = eligible(trip,input,true);
  if (state.outcome !== "ready") return state.reason === "stay-changed" ? state : fail("superseded");
  const prior = state.prior;
  if (!prior || prior.stay.mobileStayOperationId !== receipt.operationId || prior.stay.id !== receipt.stayId || prior.pin.id !== receipt.pinId
    || effect(prior.stay,prior.pin) !== receipt.effectDigest) return fail("superseded");
  return {outcome:"already-saved",operationId:receipt.operationId,trip,...prior};
}

/** Native command identity cannot move to an ownerless promotion or copy. */
export function withoutMobileStayMarkers(trip: EasyTTrip): EasyTTrip {
  if (!trip.brief.bookings?.some((row) => "mobileStayOperationId" in row || "mobileStayBinding" in row)) return trip;
  return { ...trip, brief: { ...trip.brief, bookings: trip.brief.bookings.map((row) => {
    const {mobileStayOperationId:_operation,mobileStayBinding:_binding,...booking} = row as TripBooking & Partial<MobilePlannedStay>;
    return booking;
  }) } };
}
