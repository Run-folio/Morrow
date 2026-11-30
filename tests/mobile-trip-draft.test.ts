import { strict as assert } from "node:assert";
import test from "node:test";
import { POST } from "../app/api/mobile/v1/trips/draft/route.ts";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import { projectMobileTransport } from "../lib/easyt/mobile/transport.ts";
import { markTransportLegBooked, unmarkTransportBooking } from "../lib/easyt/transport-booking.ts";
import { readTripDocument } from "../lib/easyt/trip-document.ts";

const tokyo = { name: "Tokyo", country: "Japan", countryCode: "JP", canonicalPlaceId: "tokyo", coordinates: [139.6917, 35.6895], nights: 2 };
const kyoto = { name: "Kyoto", country: "Japan", countryCode: "JP", canonicalPlaceId: "kyoto", coordinates: [135.7681, 35.0116], nights: 3 };
const input = { id: "trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f", startDate: "2027-03-03", endDate: "2027-03-10", travellers: 3, stops: [tokyo, kyoto, tokyo] };

test("produces the same canonical guest document used by Morrovia and preserves repeated destinations", () => {
  const trip = createMobileTripDraft(input);
  assert.ok(trip);
  assert.equal(trip.ownerId, null);
  assert.equal(trip.travellers, 3);
  assert.equal(readTripDocument(trip).kind, "readable");
  assert.equal(trip.stops.length, 3);
  assert.notEqual(trip.stops[0]!.id, trip.stops[2]!.id);
  assert.equal(trip.stops[0]!.canonicalPlaceId, trip.stops[2]!.canonicalPlaceId);
  assert.deepEqual(trip.stops.map((s) => s.arrivalDate), ["2027-03-03", "2027-03-05", "2027-03-08"]);
  assert.equal(trip.id, input.id);
});
test("rejects invalid dates, excess nights and malformed coordinates rather than guessing", () => {
  for (const data of [
    { ...input, startDate: "2027-02-30" },
    { ...input, endDate: "2027-03-08" },
    { ...input, travellers: 0 },
    { ...input, id: "not-a-trip" },
    { ...input, stops: [{ ...tokyo, coordinates: [195, 35] }, kyoto] },
  ]) assert.equal(createMobileTripDraft(data), null);
});

test("HTTP interface returns a private canonical draft without persisting it", async () => {
  const req = new Request("https://morrovia.com/api/mobile/v1/trips/draft", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
  });
  const res = await POST(req);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  const out = await res.json();
  assert.equal(out.trip.ownerId, null);
  assert.equal(out.trip.id, input.id);
});
test("rejects oversized or invalid request bodies without echoing them", async () => {
  const req = (body: string, contentType = "application/json") => new Request("https://morrovia.com/api/mobile/v1/trips/draft", {
    method: "POST", headers: { "content-type": contentType }, body,
  });
  assert.equal((await POST(req("x".repeat(25_000)))).status, 413);
  assert.equal((await POST(req("}", "text/plain"))).status, 415);
  assert.equal((await POST(req("}"))).status, 400);
});
test("honours validated client stop occurrence IDs through reorders",()=>{
 const first=input.id+"-stop-abc",second=input.id+"-stop-def",third=input.id+"-stop-12a";
 const stops=[{...tokyo,occurrenceId:first},{...kyoto,occurrenceId:second},{...tokyo,occurrenceId:third}];
 const trip=createMobileTripDraft({...input,stops:[stops[2],stops[0],stops[1]]});
 assert.deepEqual(trip?.stops.map(s=>s.id),[third,first,second]);
 assert.equal(createMobileTripDraft({...input,stops:[stops[0],stops[1],{...tokyo,occurrenceId:first}]}),null);
 assert.equal(createMobileTripDraft({...input,stops:[stops[0],stops[1],{...tokyo,occurrenceId:"another-trip-stop-1"}]}),null);
});

test("native draft includes a transport read model for its exact canonical revision", async () => {
  const res = await POST(new Request("https://staging.morrovia.com/api/mobile/v1/trips/draft", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
  }));
  const { trip, transport } = await res.json();
  assert.ok(transport, "mobile draft is missing its Transport projection");
  assert.equal(transport.tripId, trip.id);
  assert.equal(transport.revision, trip.updatedAt);
  assert.deepEqual(transport.legs.map((leg: { from: { id: string }; to: { id: string } }) => [leg.from.id, leg.to.id]),
    [[trip.stops[0].id, trip.stops[1].id], [trip.stops[1].id, trip.stops[2].id]]);
  assert.notEqual(transport.legs[0].from.id, transport.legs[1].to.id);
});

test("mobile transport preserves honest timing and kept booking states without personal details", () => {
  const trip = createMobileTripDraft(input);
  assert.ok(trip);
  const [outbound, returning] = trip.legs.filter((leg) => leg.classification !== "arrival");
  assert.ok(outbound && returning);
  outbound.mode = "train"; outbound.provider = "Rail estimate"; outbound.provenance = "planning_estimate";
  outbound.scheduleNeedsChecking = true; outbound.durationMinutes = 195; outbound.doorToDoorMinutes = 195;
  returning.mode = "unknown"; returning.durationMinutes = null; returning.doorToDoorMinutes = null; returning.headlineMinutes = null;
  returning.routeMetadata = {};

  const baseline = projectMobileTransport(trip);
  assert.match(baseline.legs[0]?.timing ?? "", /^~3h 15m$/);
  assert.equal(baseline.legs[0]?.timingState, "check-timetable");
  assert.equal(baseline.legs[0]?.bookingState, "not-booked");
  assert.equal(baseline.legs[1]?.timing, null);
  assert.equal(baseline.legs[1]?.timingState, "needs-checking");
  assert.equal(baseline.legs[1]?.bookingState, "not-applicable");

  const marked = markTransportLegBooked(trip, outbound.id, { confirmation: "SYNTHETIC-LOCATOR", url: "https://example.invalid/private", note: "private note" });
  assert.notEqual(marked, trip);
  assert.equal(projectMobileTransport(marked).legs[0]?.bookingState, "marked-by-you");
  assert.doesNotMatch(JSON.stringify(projectMobileTransport(marked)), /SYNTHETIC-LOCATOR|private note|example.invalid|ownerId/);

  const saved = marked.brief.bookings?.[0];
  assert.ok(saved);
  const unmarked = unmarkTransportBooking(marked, saved.id);
  assert.equal(projectMobileTransport(unmarked).legs[0]?.bookingState, "not-booked");
  assert.equal(unmarked.brief.bookings?.[0]?.confirmation, "SYNTHETIC-LOCATOR");

  const changed = { ...marked, legs: [{ ...outbound, mode: "ferry" as const }, returning] };
  assert.equal(projectMobileTransport(changed).legs[0]?.bookingState, "route-changed");
  const removed = { ...marked, legs: [returning] };
  assert.equal(projectMobileTransport(removed).unmatchedBookingCount, 1);
});

test("a one-stop trip with an unspecified origin does not show an invented connection", () => {
  const trip = createMobileTripDraft({ ...input, stops: [{ ...tokyo, nights: 7 }] });
  assert.ok(trip);
  assert.deepEqual(projectMobileTransport(trip).legs, []);
});
