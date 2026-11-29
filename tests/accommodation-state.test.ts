import assert from "node:assert/strict";
import test from "node:test";
import { accommodationDatesReady, accommodationProgress, removeStayBooking, stayBookingForStop, upsertStayBooking } from "../lib/easyt/accommodation.ts";
import type { EasyTTrip } from "../lib/easyt/trip.ts";

const trip = (): EasyTTrip => ({
  schemaVersion: 1, id: "accommodation", ownerId: null, title: "Accommodation", status: "draft", startDate: "2026-10-01", endDate: "2026-10-06", travellers: 2, currency: "GBP",
  brief: { origin: "London", mustDo: "", pace: "slow", hotelChanges: "few", budgetBand: "mid", selectedPlaces: {} },
  stops: [
    { id: "paris", order: 0, name: "Paris", country: "France", latitude: 48.85, longitude: 2.35, arrivalDate: "2026-10-01", departureDate: "2026-10-03", nights: 2 },
    { id: "rome", order: 1, name: "Rome", country: "Italy", latitude: 41.9, longitude: 12.49, arrivalDate: "2026-10-03", departureDate: "2026-10-06", nights: 3 },
  ],
  legs: [], planItems: [], recommendations: [], createdAt: "2026-08-01", updatedAt: "2026-08-01",
});

test("derives accommodation completion only from canonical saved stay bookings", () => {
  const source = trip();
  assert.deepEqual(accommodationProgress(source), { stops: source.stops, sortedCount: 0, datesReadyCount: 2, complete: false });

  source.brief.bookings = [{ id: "stay-paris", type: "stay", title: "Hotel Paris", date: "2026-10-01", confirmation: null, url: null }];
  assert.equal(accommodationProgress(source).sortedCount, 1);
  assert.equal(stayBookingForStop(source, source.stops[0])?.title, "Hotel Paris");

  source.brief.bookings.push({ id: "stay-rome", type: "stay", title: "Hotel Rome", date: "2026-10-03", confirmation: null, url: null });
  assert.equal(accommodationProgress(source).complete, true);
});

test("positive-night stops with missing or invalid dates remain in readiness", () => {
  const source = trip();
  source.stops[0] = { ...source.stops[0], arrivalDate: null, departureDate: null };
  source.stops[1] = { ...source.stops[1], arrivalDate: "2026-02-31", departureDate: "2026-02-20" };
  source.brief.bookings = [{ id: "stay-paris", type: "stay", title: "Paris stay", date: null, confirmation: null, url: null }];

  const progress = accommodationProgress(source);
  assert.equal(progress.stops.length, 2);
  assert.equal(progress.sortedCount, 1);
  assert.equal(progress.datesReadyCount, 0);
  assert.equal(progress.complete, false);
  assert.equal(accommodationDatesReady(source.stops[0]), false);
  assert.equal(accommodationDatesReady(source.stops[1]), false);
});

test("itinerary add, edit and remove use the canonical stay booking and immediately sync derived state", () => {
  const source = trip();
  const added = upsertStayBooking(source, "rome", { title: " Hotel Artemide ", url: "https://hotel.example/booking" });
  assert.equal(stayBookingForStop(added, added.stops[1])?.title, "Hotel Artemide");
  assert.equal(stayBookingForStop(added, added.stops[1])?.confirmation, null);
  assert.equal(accommodationProgress(added).sortedCount, 1);

  const edited = upsertStayBooking(added, "rome", { title: "Hotel Artemide Roma", confirmation: "OPTIONAL-REF" });
  assert.equal(stayBookingForStop(edited, edited.stops[1])?.title, "Hotel Artemide Roma");
  assert.equal(stayBookingForStop(edited, edited.stops[1])?.date, "2026-10-03");
  assert.equal(edited.brief.bookings?.filter((booking) => booking.id === "stay-rome").length, 1);

  const removed = removeStayBooking(edited, "rome");
  assert.equal(stayBookingForStop(removed, removed.stops[1]), undefined);
  assert.equal(accommodationProgress(removed).sortedCount, 0);
});

test("invalid or missing stop accommodation writes fail closed", () => {
  const source = trip();
  assert.equal(upsertStayBooking(source, "missing", { title: "Hotel" }), source);
  assert.equal(upsertStayBooking(source, "rome", { title: "  " }), source);
  assert.equal(removeStayBooking(source, "rome"), source);
});

test("manual confirmed stay is create-only and bound to the rendered owner, trip, visit and dates", async () => {
  const { manualStayVisitKey, recordBookedStayForVisit } = await import("../lib/easyt/accommodation.ts");
  const source = trip(), key = manualStayVisitKey(source, "rome")!;
  const add = (value = source, title = "  Hotel  Roma  ") => recordBookedStayForVisit(value, "rome", key, title);
  const saved = add();
  assert.equal(saved.brief.bookings?.length, 1);
  assert.deepEqual(saved.brief.bookings?.[0], { id: "stay-rome", type: "stay", title: "Hotel Roma", date: "2026-10-03", confirmation: null, url: null, location: null });
  assert.equal(add(saved), saved);
  assert.equal(add(source,"   "), source);
  assert.equal(add(source,"x".repeat(161)), source);
  for (const changed of [
    {...source, id: "different"}, {...source, ownerId: "other"}, {...source, stops: []},
    {...source, stops: source.stops.map(stop => ({...stop, arrivalDate:"2026-10-04"}))},
    {...source, stops: source.stops.map(stop => ({...stop, name:"Other city"}))},
    {...source, stops: source.stops.map(stop => ({...stop, nights:0}))},
    {...source, brief:{...source.brief, bookings:[{id:"old",type:"stay" as const,title:"Imported inn",date:"2026-10-04",url:null,confirmation:"REF"}]}},
    {...source, brief:{...source.brief, bookings:[{id:"stay-rome",type:"transport" as const,title:"Existing transfer",date:null,url:null,confirmation:null}]}},
  ]) assert.equal(add(changed),changed);
  const repeated = {...source,stops:[...source.stops, {...source.stops[1], id:"rome-again",arrivalDate:"2026-10-08",departureDate:"2026-10-10"}]};
  assert.equal(recordBookedStayForVisit(repeated,"rome-again",key,"New inn"),repeated);
});

test("changing or removing a mapped choice cannot replace a recorded booking or carry its reference to another property", async () => {
  const { planMappedStayForStop, clearPlannedMappedStayForStop } = await import("../lib/easyt/accommodation.ts");
  const source = trip();
  source.planItems = [{ stopId: "rome", dayNumber: 3 }] as EasyTTrip["planItems"];
  const place = { id: "new", name: "Another hotel", address: "Rome", coordinates: [12.49, 41.9] } as Parameters<typeof planMappedStayForStop>[2];
  const original = upsertStayBooking(source, "rome", { title: "Recorded hotel", confirmation: "REF", url: "https://example.com" });
  const manual = upsertStayBooking(source, "rome", { title: "Manually recorded hotel" });
  for (const existing of [original, manual]) {
    assert.equal(planMappedStayForStop(existing, "rome", place), existing);
    assert.equal(clearPlannedMappedStayForStop(existing, "rome", place), existing);
  }
  const planned = planMappedStayForStop(source, "rome", place);
  assert.equal(stayBookingForStop(planned, source.stops[1])?.title, place.name);
  const hotelB = { ...place, id: "second", name: "Second hotel" };
  assert.equal(clearPlannedMappedStayForStop(planned, "rome", hotelB), planned);
  const replaced = planMappedStayForStop(planned, "rome", hotelB);
  assert.equal(stayBookingForStop(replaced, source.stops[1])?.title, "Second hotel");
  assert.equal(stayBookingForStop(replaced, source.stops[1])?.confirmation, null);
  assert.equal(stayBookingForStop(clearPlannedMappedStayForStop(replaced, "rome", hotelB), source.stops[1]), undefined);
});
