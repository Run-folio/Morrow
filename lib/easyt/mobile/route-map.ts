import { guardTripRoutingGeometry } from "../geographic-binding.ts";
import { mapRouteLegsFromTrip, mapRouteMarkerCoordinates, type MapRouteLeg } from "../map-spatial-context.ts";
import { tripWithEffectiveTransportChoices } from "../transport-mode-choice.ts";
import { endEndpointForTrip, originEndpointForTrip, stopEndpoint } from "../trip-legs.ts";
import { overviewRouteSteps } from "../trip-overview-route-steps.ts";
import type { EasyTTrip } from "../trip.ts";
import { projectMobileTransport } from "./transport.ts";

type Point = [number, number];
type MapPath = { coordinates: Point[]; kind: "routed" | "approximate" };
const maxPoints = 1024;
const maxSnapshotPoints = 32_000;
const maxSegments = 32;
const finiteWgs84 = (value: unknown): value is Point => Array.isArray(value) && value.length === 2
  && Number.isFinite(value[0]) && Math.abs(value[0]) <= 180 && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90;
const samePoint = (left: Point, right: Point) => left[0] === right[0] && left[1] === right[1];

function savedPath(from: Point, to: Point, geometry: unknown, limit: number): MapPath | null {
  // An invalid interior value invalidates the entire stored line. Never join the good points across it.
  if (Array.isArray(geometry) && geometry.length >= 2 && geometry.every(finiteWgs84)
      && geometry.some(point => !samePoint(point, geometry[0]!))) {
    const coordinates = geometry.length <= limit ? [...geometry] : Array.from({ length: limit }, (_, index) =>
      geometry[Math.round(index * (geometry.length - 1) / (limit - 1))]!);
    // A heavily reduced loop can have identical sampled points despite different source coordinates.
    if (coordinates.some(point => !samePoint(point, coordinates[0]!))) return { coordinates, kind: "routed" };
  }
  if (samePoint(from, to)) return null;
  return { coordinates: [from, to], kind: "approximate" };
}

function pathsForLeg(leg: MapRouteLeg, pointsPerLeg: number) {
  const segments = leg.routeSegments?.length && leg.routeSegments.length <= maxSegments
    ? leg.routeSegments : [{ fromCoordinates: leg.fromCoordinates, toCoordinates: leg.toCoordinates, routeGeometry: leg.mode === "unknown" ? undefined : leg.routeGeometry }];
  const limit = Math.max(2, Math.min(maxPoints, Math.floor(pointsPerLeg / segments.length)));
  return segments.flatMap(segment => {
    if (!finiteWgs84(segment.fromCoordinates) || !finiteWgs84(segment.toCoordinates)) return [];
    const path = savedPath(segment.fromCoordinates, segment.toCoordinates, segment.routeGeometry, limit);
    return path ? [path] : [];
  });
}

/** Render only the current revision’s trusted geography and transport, never a provider lookup or a writable trip. */
export function projectMobileRouteMap(trip: EasyTTrip, canMark = false) {
  const safe = guardTripRoutingGeometry(trip);
  const transport = projectMobileTransport(trip, canMark);
  const stops = overviewRouteSteps(safe).filter(({ name }) => name.trim()).map(({ id, name, kind, stop }) => {
    const endpoint = stop ? stopEndpoint(stop) : kind === "origin" ? originEndpointForTrip(safe) : endEndpointForTrip(safe);
    const coordinates = endpoint?.coordinates;
    return { id, name, coordinates: finiteWgs84(coordinates) ? coordinates : null };
  });
  if (stops.length > 500 || transport.legs.length > 500) throw new RangeError("Too many map entries.");
  const mapped = new Set(stops.flatMap(stop => stop.coordinates ? [stop.id] : []));
  const transportById = new Map(transport.legs.map(leg => [leg.id, leg]));
  const source = mapRouteLegsFromTrip(tripWithEffectiveTransportChoices(safe)).filter(leg => {
    const same = transportById.get(leg.id);
    return same && same.from.id === leg.fromStopId && same.to.id === leg.toStopId
      && mapped.has(leg.fromStopId) && mapped.has(leg.toStopId);
  });
  // Path budget applies to the entire snapshot, including a very long existing web trip.
  const perLeg = Math.floor(maxSnapshotPoints / Math.max(1, source.length));
  let orsAttribution = false;
  const legs = source.flatMap(leg => {
    const paths = pathsForLeg(leg, perLeg);
    if (!paths.length) return [];
    const middlePath = paths[Math.floor(paths.length / 2)]!;
    const marker = mapRouteMarkerCoordinates({ ...leg, fromCoordinates: middlePath.coordinates[0]!,
      toCoordinates: middlePath.coordinates.at(-1)!, routeGeometry: middlePath.kind === "routed" ? middlePath.coordinates : undefined });
    if (leg.routeProvider === "openrouteservice" && paths.some(path => path.kind === "routed")) orsAttribution = true;
    return [{ id: leg.id, fromId: leg.fromStopId, toId: leg.toStopId, marker, paths }];
  });
  return { tripId: trip.id, revision: trip.updatedAt, stops, legs, transport, orsAttribution };
}
