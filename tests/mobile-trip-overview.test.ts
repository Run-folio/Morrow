import assert from "node:assert/strict";
import test from "node:test";
import { projectMobileOverview } from "../lib/easyt/mobile/overview.ts";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";

const tokyo = { name: "Tokyo", country: "Japan", canonicalPlaceId: "tokyo", coordinates: [139.6917, 35.6895], nights: 2 };
const kyoto = { name: "Kyoto", country: "Japan", canonicalPlaceId: "kyoto", coordinates: [135.7681, 35.0116], nights: 2 };
function trip() {
  const t = createMobileTripDraft({ id: "trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f", startDate: "2027-03-03", endDate: "2027-03-09", travellers: 2, stops: [tokyo, kyoto, tokyo] });
  assert.ok(t);
  return t;
}

test("Overview keeps real dates, repeated route occurrences and the exact stored revision", () => {
  const t = trip();
  const o = projectMobileOverview(t);
  assert.equal(o.revision, t.updatedAt);
  assert.equal(o.durationDays, 7);
  assert.equal(o.overnightStops, 3);
  assert.equal(o.transfers, 2);
  assert.deepEqual(o.route.map((value) => value.id), [t.stops[0]?.id, t.stops[1]?.id, t.stops[2]?.id]);
  assert.notEqual(o.route[0]?.id, o.route[2]?.id);
  assert.deepEqual(o.route.map((value) => value.nightsLabel), ["2 nights", "2 nights", "2 nights"]);
  assert.equal(o.progress.days.current, 0, "generated outlines are not user planned days");
  assert.equal(o.progress.days.total, 7);
  assert.doesNotMatch(JSON.stringify(o), /photo|url|http|ownerId|coverageConfirmed/);
});

test("Overview counts only valid authored days and does not double-count a stay on repeated visits", () => {
  const t = trip();
  t.brief.dayNotes = { 1: ["Note"], 2: ["   "], 50: ["Old day"] };
  t.brief.customActivities = { 1: ["Walk"] };
  t.brief.bookings = [{ id: `stay-${t.stops[0]!.id}`, title: "Tokyo lodging", type: "stay", date: "2027-03-03", confirmation: "PRIVATE TEST NOTE", url: "https://example.invalid/private" }];
  const source = JSON.stringify(t);
  const o = projectMobileOverview(t);
  assert.equal(o.progress.days.current, 1);
  assert.equal(o.progress.stays.current, 1);
  assert.equal(o.progress.stays.total, 3);
  assert.doesNotMatch(JSON.stringify(o), /PRIVATE TEST NOTE|example.invalid/);
  assert.equal(JSON.stringify(t), source);
});

test("Overview leaves uncertain dates, nights and missing transport unresolved", () => {
  const t = trip();
  t.endDate = "2027-02-30";t.legs = [];t.stops[0]!.nights = null;
  const o = projectMobileOverview(t);
  assert.equal(o.durationDays, null);
  assert.equal(o.overnightStops, null);
  assert.equal(o.transfers, null);
  for (const key of ["days", "stays", "transport"] as const) assert.equal(o.progress[key].total, null);
  assert.equal(o.route[0]?.nightsLabel, "Nights to confirm");
});

test("an activity on a stale duplicate day does not count as planning on the real date", () => {
  const t = trip(), valid = t.planItems[0];
  assert.ok(valid);
  const stale = { ...valid, id: "stale-duplicate", date: "2026-03-03" };
  t.planItems.push(stale);
  t.brief.itineraryIdeas = [{ id: "idea", dayId: stale.id, stopId: stale.stopId, placeId: "walk", title: "Walk", category: "activity", source: "traveller-visit-intent", reasons: [] }];
  assert.equal(projectMobileOverview(t).progress.days.current, 0);
});

test("one saved leg cannot make a three-stop route’s transport look complete", () => {
  const t = trip();
  t.legs = t.legs.filter((leg) => leg.toStopId !== t.stops[2]?.id);
  const o = projectMobileOverview(t);
  assert.equal(o.route.length, 3);
  assert.equal(o.transfers, null);
  assert.deepEqual(o.progress.transport, { current: null, total: null });
});
