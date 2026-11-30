import assert from "node:assert/strict";
import test from "node:test";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import { duplicateTripDocument, remapTripStopReferences, tripStopReferenceInvariantIssues } from "../lib/easyt/trip-promotion.ts";
import { readTripDocument } from "../lib/easyt/trip-document.ts";
import * as helpers from "../lib/easyt/personal-plans.ts";

const id = "555b5ef9-227d-4989-97a1-76825c6448e0";
function sample() {
  const tokyo = { name: "Tokyo", country: "Japan", canonicalPlaceId: "tokyo", coordinates: [139.69, 35.68], nights: 2 };
  const kyoto = { name: "Kyoto", country: "Japan", canonicalPlaceId: "kyoto", coordinates: [135.76, 35.01], nights: 2 };
  const trip = createMobileTripDraft({ id: "trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f", startDate: "2027-03-03", endDate: "2027-03-09", travellers: 2, stops: [tokyo, kyoto, tokyo] });
  assert.ok(trip);
  const day = trip.planItems[0]!;
  const request = { id, expectedRevision: trip.updatedAt, dayId: day.id, stopId: day.stopId, date: day.date, title: "  Run with Aiko  ", startsAt: "16:00" };
  return { trip, request };
}

test("maps exact clock and optional authored fields into a standalone canonical record", () => {
  const { request } = sample();
  const input = helpers.readPersonalPlanCreate(request);
  assert.deepEqual(input, { expectedRevision: request.expectedRevision, plan: { id, dayId: request.dayId, stopId: request.stopId, date: request.date, title: "Run with Aiko", startsAt: "16:00", location: "", notes: "" } });
  assert.equal(helpers.readPersonalPlanCreate({ ...request, startsAt: "24:00" }), null);
  assert.equal(helpers.readPersonalPlanCreate({ ...request, startsAt: "16:00\n" }), null);
  assert.equal(helpers.readPersonalPlanCreate({ ...request, id: request.id + "\n" }), null);
  assert.equal(helpers.readPersonalPlanCreate({ ...request, notes: "\ud800" }), null);
  assert.equal(helpers.readPersonalPlanCreate({ ...request, date: "2027-02-29" }), null);
  assert.equal(helpers.readPersonalPlanCreate({ ...request, notes: "x".repeat(1001) }), null);
  assert.equal(helpers.readPersonalPlanCreate({ ...request, notes: '\u0000bad' }), null);
  assert.equal(helpers.readPersonalPlanCreate({ ...request, provider: "pretend" }), null);
});

test("bounds the actual streamed request and does not accept undeclared media", async () => {
  const { request } = sample();
  const send = (body: string, contentType = "application/json") =>
    new Request("https://staging.morrovia.com/", { method: "POST", headers: { "Content-Type": contentType }, body });
  assert.ok(await helpers.readPersonalPlanBody(send(JSON.stringify(request))));
  assert.equal(await helpers.readPersonalPlanBody(send(JSON.stringify(request), "text/plain")), null);
  assert.equal(await helpers.readPersonalPlanBody(send("🚃".repeat(3000))), "too-large");
});

test("only accepts an unambiguous real day, date and stop occurrence in the current revision", () => {
  const { trip, request } = sample();
  assert.equal(helpers.personalPlanDecision(trip, helpers.readPersonalPlanCreate(request)!), "create");
  const otherStop = trip.stops.at(-1)!.id;
  assert.equal(helpers.personalPlanDecision(trip, helpers.readPersonalPlanCreate({ ...request, stopId: otherStop })!), "day-changed");
  assert.equal(helpers.personalPlanDecision(trip, helpers.readPersonalPlanCreate({ ...request, date: "2027-03-04" })!), "day-changed");
  assert.equal(helpers.personalPlanDecision(trip, helpers.readPersonalPlanCreate({ ...request, expectedRevision: "2000-01-01T00:00:00.000Z" })!), "revision-changed");
  trip.planItems.push({ ...trip.planItems[0]! });
  assert.equal(helpers.personalPlanDecision(trip, helpers.readPersonalPlanCreate(request)!), "day-changed");
});

test("retries acknowledge exact still-bound records before checking the revision, never mutate a reused ID", () => {
  const { trip, request } = sample();
  const input = helpers.readPersonalPlanCreate(request)!;
  trip.brief.personalPlans = [input.plan];
  trip.updatedAt = "2026-01-01T00:00:00.000Z";
  assert.equal(helpers.personalPlanDecision(trip, input), "already-saved");
  trip.planItems = [];
  assert.equal(helpers.personalPlanDecision(trip, input), "day-changed");
  assert.equal(helpers.personalPlanDecision(trip, helpers.readPersonalPlanCreate({ ...request, startsAt: "16:15" })!), "id-conflict");
});

test("validation keeps immutable orphan plans but rejects a duplicate or malformed stored ID", () => {
  const { trip, request } = sample();
  const canonical = helpers.readPersonalPlanCreate(request)!.plan;
  trip.brief.personalPlans = [canonical];
  trip.planItems = [];
  const decoded = readTripDocument(trip);
  assert.equal(decoded.kind, "readable");
  if (decoded.kind === "readable") assert.deepEqual(decoded.trip.brief.personalPlans, [canonical]);
  trip.brief.personalPlans.push({ ...canonical, startsAt: "17:00" });
  assert.equal(readTripDocument(trip).kind, "invalid");
});


test("route remap holds original personal plan binding and shared copies omit the private record", () => {
  const { trip, request } = sample();
  const plan = helpers.readPersonalPlanCreate({ ...request, notes: "Private note" })!.plan;
  trip.brief.personalPlans = [plan];
  const rekeyed = remapTripStopReferences(trip, new Map([[plan.stopId, "new-occurrence"]]));
  assert.deepEqual(rekeyed.brief.personalPlans, [plan]);
  assert.equal(helpers.personalPlanDayIsCurrent(rekeyed, plan), false);
  assert.ok(!tripStopReferenceInvariantIssues(rekeyed).includes(plan.stopId), "held personal plans are not broken live route pointers");

  let i = 0;
  const copy = duplicateTripDocument(trip, { id: "shared-copy", now: trip.updatedAt, nextId: () => String(++i) });
  assert.equal(copy.brief.personalPlans, undefined);
  assert.doesNotMatch(JSON.stringify(copy), /Private note/);
  assert.deepEqual(trip.brief.personalPlans, [plan]);
});

test("Overview counts a currently bound plan as a shaped day, but not after its occurrence moves", async () => {
  const { projectMobileOverview } = await import("../lib/easyt/mobile/overview.ts");
  const { trip, request } = sample();
  const plan = helpers.readPersonalPlanCreate({ ...request, notes: "Private note" })!.plan;
  trip.brief.personalPlans = [plan];
  assert.equal(projectMobileOverview(trip).progress.days.current, 1);
  assert.doesNotMatch(JSON.stringify(projectMobileOverview(trip)), /Private note|Run with Aiko/);
  const row = trip.planItems.find((day) => day.id === plan.dayId)!;
  row.stopId = trip.stops.at(-1)!.id;
  assert.equal(projectMobileOverview(trip).progress.days.current, 0);
});
