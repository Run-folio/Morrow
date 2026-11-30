import assert from "node:assert/strict";
import test from "node:test";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import { readPersonalPlanCreate, readPersonalPlanEdit, personalPlanEditDecision } from "../lib/easyt/personal-plans.ts";
import { creationIntentDigest, editIntentDigest } from "../lib/easyt/personal-plan-receipts.server.ts";

const id = "555b5ef9-227d-4989-97a1-76825c6448e0";
const operationId = "cfaadd7a-a53a-4d21-8030-83fbd14ab7eb";
function fixture() {
  const place = { name: "Tokyo", country: "Japan", canonicalPlaceId: "tokyo", coordinates: [139.69, 35.68], nights: 2 };
  const trip = createMobileTripDraft({ id: "trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f", startDate: "2027-03-03", endDate: "2027-03-05", travellers: 2, stops: [place] });
  assert.ok(trip);
  const day = trip.planItems[0]!;
  const booking = { expectedRevision: trip.updatedAt, dayId: day.id, stopId: day.stopId, date: day.date, title: "Original", startsAt: "16:00" };
  const original = readPersonalPlanCreate({ ...booking, id })!.plan;
  trip.brief.personalPlans = [original];
  const request = { ...booking, operationId, title: "Different title", startsAt: "17:30" };
  return { trip, original, request };
}

test("edit parser takes plan ID only from the path and normalizes the four authored fields", () => {
  const { request } = fixture();
  const command = readPersonalPlanEdit({ ...request, title: "   Different title " }, id);
  assert.ok(command);
  assert.equal(command.operationId, operationId);
  assert.deepEqual(command.plan, { id, dayId: request.dayId, stopId: request.stopId, date: request.date, title: "Different title", startsAt: "17:30", location: "", notes: "" });
  assert.equal(readPersonalPlanEdit({ ...request, id }, id), null);
  assert.equal(readPersonalPlanEdit({ ...request, operationId: "invalid" }, id), null);
  assert.equal(readPersonalPlanEdit({ ...request, startsAt: "24:00" }, id), null);
});

test("new edits require current revision and preserve exact existing calendar binding", () => {
  const { trip, original, request } = fixture();
  const edit = (patch = {}) => readPersonalPlanEdit({ ...request, ...patch }, id)!;
  assert.equal(personalPlanEditDecision(trip, edit()), "update");
  assert.equal(personalPlanEditDecision(trip, edit({ date: "2027-03-04" })), "day-changed");
  assert.equal(personalPlanEditDecision(trip, edit({ expectedRevision: "2020-01-01T00:00:00.000Z" })), "revision-changed");
  assert.equal(personalPlanEditDecision(trip, edit({ title: original.title, startsAt: original.startsAt })), "no-changes");
  trip.planItems = [];
  assert.equal(personalPlanEditDecision(trip, edit()), "day-changed");
});

test("an exact receipt must be newest for this plan, still bound and match current fields", () => {
  const { trip, request } = fixture();
  const command = readPersonalPlanEdit(request, id)!;
  trip.brief.personalPlans = [command.plan];
  trip.updatedAt = "2029-01-01T00:00:00.000Z";
  assert.equal(personalPlanEditDecision(trip, command, { matches: true, superseded: false }), "already-saved");
  assert.equal(personalPlanEditDecision(trip, command, { matches: true, superseded: true }), "superseded");
  assert.equal(personalPlanEditDecision(trip, command, { matches: false, superseded: false }), "operation-conflict");
  trip.planItems = [];
  assert.equal(personalPlanEditDecision(trip, command, { matches: true, superseded: false }), "day-changed");
});

test("edit digest binds original revision, while immutable creation intent is separate from edit intent", () => {
  const { original, request } = fixture();
  const originalIntent = creationIntentDigest(original);
  const first = readPersonalPlanEdit(request, id)!;
  const amended = readPersonalPlanEdit({ ...request, expectedRevision: "2028-01-01T00:00:00.000Z" }, id)!;
  assert.notEqual(editIntentDigest(first), editIntentDigest(amended));
  assert.notEqual(originalIntent, creationIntentDigest(first.plan));
  assert.notEqual(originalIntent, editIntentDigest(first));
  assert.match(originalIntent, /^[a-f0-9]{64}$/);
});
