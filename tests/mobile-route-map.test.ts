import assert from "node:assert/strict";
import test from "node:test";
import { projectMobileRouteMap } from "../lib/easyt/mobile/route-map.ts";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import { projectMobileTransport } from "../lib/easyt/mobile/transport.ts";

function draft() {
  const tokyo = { name: "Tokyo", country: "Japan", canonicalPlaceId: "tokyo", coordinates: [139.6917, 35.6895], nights: 2 };
  const kyoto = { name: "Kyoto", country: "Japan", canonicalPlaceId: "kyoto", coordinates: [135.7681, 35.0116], nights: 2 };
  const trip = createMobileTripDraft({ id: "trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f", startDate: "2027-03-03", endDate: "2027-03-09", travellers: 2, stops: [tokyo, kyoto, tokyo] });
  assert.ok(trip);
  return trip;
}

test("route map retains real coordinates, ordered occurrences and matching Transport IDs for the exact revision", () => {
  const trip = draft();
  trip.brief.dayNotes = { 1: ["Private day text"] };
  const before = JSON.stringify(trip);
  const map = projectMobileRouteMap(trip);
  assert.equal(JSON.stringify(trip), before);
  assert.equal(map.tripId, trip.id);
  assert.equal(map.revision, trip.updatedAt);
  assert.deepEqual(map.stops.map(({ id, name, coordinates }) => [id, name, coordinates]), trip.stops.map(stop => [stop.id, stop.name, [stop.longitude, stop.latitude]]));
  assert.notEqual(map.stops[0]?.id, map.stops[2]?.id);
  assert.deepEqual(map.transport, projectMobileTransport(trip));
  assert.deepEqual(map.legs.map(({ id, fromId, toId }) => [id, fromId, toId]), map.transport.legs.map(({ id, from, to }) => [id, from.id, to.id]));
  assert.doesNotMatch(JSON.stringify(map), /Private day text|ownerId/);
});

test("unverified places remain in the ordered list but do not generate a pin or connecting shortcut", () => {
  const trip = draft();
  const stop = trip.stops[1]!;
  stop.longitude = -73.9857;
  const map = projectMobileRouteMap(trip);
  assert.deepEqual(map.stops.map(({ name }) => name), ["Tokyo", "Kyoto", "Tokyo"]);
  assert.equal(map.stops[1]?.coordinates, null);
  assert.equal(map.legs.length, 0);
  assert.equal(map.transport.legs.length, 2);
});

test("valid stored route points are retained, while a broken path is explicitly approximate", () => {
  const trip = draft();
  const points: [number, number][] = [[139.6917, 35.6895], [138.7, 35.66], [135.7681, 35.0116]];
  const outward = trip.legs.find((leg) => leg.fromStopId === trip.stops[0]!.id)!;
  const inbound = trip.legs.find((leg) => leg.fromStopId === trip.stops[1]!.id)!;
  outward.mode = "train";
  outward.routeGeometry = points;
  inbound.mode = "train";
  inbound.routeGeometry = [[135.7681, 35.0116], [181, 35], [139.6917, 35.6895]];
  const map = projectMobileRouteMap(trip);
  assert.deepEqual(map.legs[0]?.paths, [{ kind: "routed", coordinates: points }]);
  assert.deepEqual(map.legs[0]?.marker, points[1]);
  assert.deepEqual(map.legs[1]?.paths, [{ kind: "approximate", coordinates: [points[2], points[0]] }]);
});

test("geometry cap keeps both ends of a long stored path without extrapolating missing legs", () => {
  const trip = draft();
  const first = trip.legs.find((leg) => leg.fromStopId === trip.stops[0]!.id)!;
  const points: [number, number][] = Array.from({ length: 2500 }, (_, i) => [139.6917 - i * 0.001, 35.6895 - i * 0.0001]);
  first.mode = "train";
  first.routeGeometry = points;
  trip.legs = [first];
  const map = projectMobileRouteMap(trip);
  assert.equal(map.stops.length, 3);
  assert.equal(map.legs.length, 1);
  assert.equal(map.legs[0]?.paths[0]?.coordinates.length, 1024);
  assert.deepEqual(map.legs[0]?.paths[0]?.coordinates[0], points[0]);
  assert.deepEqual(map.legs[0]?.paths[0]?.coordinates.at(-1), points.at(-1));
});

test("provider credit accompanies shown routings but an unknown leg never draws a driving reference as its route", () => {
  const trip = draft();
  const first = trip.legs.find(leg => leg.fromStopId === trip.stops[0]!.id)!;
  const points: [number, number][] = [[139.6917, 35.6895], [138.7, 35.66], [135.7681, 35.0116]];
  first.roadEstimate = { provider: "openrouteservice", profile: "driving-car", provenance: "routed", checkedAt: "2027-01-01T12:00:00.000Z",
    distanceKm: 500, durationMinutes: 360, confidence: "medium", routeGeometry: points, attribution: "OpenStreetMap", warnings: [] };
  first.mode = "unknown";
  const unknown = projectMobileRouteMap(trip);
  assert.equal(unknown.orsAttribution, false);
  assert.deepEqual(unknown.legs[0]?.paths, [{ kind: "approximate", coordinates: [points[0], points[2]] }]);
  first.mode = "road";
  first.routeGeometry = points;
  first.routeMetadata = { ...first.routeMetadata, roadRouting: { provider: "openrouteservice" } };
  const routed = projectMobileRouteMap(trip);
  assert.equal(routed.orsAttribution, true);
  assert.deepEqual(routed.legs[0]?.paths, [{ kind: "routed", coordinates: points }]);
});
