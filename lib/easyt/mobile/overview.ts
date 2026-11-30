import { deriveItineraryCoverage, deriveTripDateFacts, formatTripNights } from "../trip-facts.ts";
import { personalPlanDayIsCurrent } from "../personal-plans.ts";
import { isoDateKey } from "../trip-lifecycle.ts";
import { shapedItineraryDayNumbers } from "../trip-overview-readiness.ts";
import { overviewRouteSteps } from "../trip-overview-route-steps.ts";
import type { EasyTTrip } from "../trip.ts";
import { projectMobileTransport } from "./transport.ts";
import { projectMobileStays } from "./stays.ts";

const progress = (current: number, total: number | null) => ({
  current: total === null ? null : Math.min(current, total),
  total,
});

/** A read-only summary derived from the same stored trip revision and shared web selectors. */
export function projectMobileOverview(trip: EasyTTrip) {
  const dates = deriveTripDateFacts(trip);
  const route = overviewRouteSteps(trip).filter(({ name }) => name.trim()).map((step) => ({
    id: step.id,
    name: step.name,
    nightsLabel: step.stop ? formatTripNights(step.stop.nights) : step.kind === "origin" ? "Start" : "Trip end",
  }));
  const hasKnownNights = trip.stops.length > 0 && trip.stops.every(({ nights }) =>
    typeof nights === "number" && Number.isInteger(nights) && nights >= 0);
  const stays = projectMobileStays(trip).stops;
  // Exclude stale dated IDs before following an authored activity’s day reference.
  const currentDays = trip.planItems.filter((item) => {
    if (!dates.start || dates.durationDays === null || !Number.isInteger(item.dayNumber)
      || item.dayNumber < 1 || item.dayNumber > dates.durationDays) return false;
    const expected = new Date(dates.start);
    expected.setDate(expected.getDate() + item.dayNumber - 1);
    return item.date === isoDateKey(expected);
  });
  const shaped = shapedItineraryDayNumbers({ ...trip, planItems: currentDays });
  const currentDayById = new Map(currentDays.map((day) => [day.id, day.dayNumber]));
  for (const plan of trip.brief.personalPlans ?? []) {
    const dayNumber = currentDayById.get(plan.dayId);
    if (dayNumber !== undefined && personalPlanDayIsCurrent(trip, plan)) shaped.add(dayNumber);
  }
  const authoredDays = deriveItineraryCoverage({ ...trip, planItems: currentDays.filter((day) => shaped.has(day.dayNumber)) }).plannedDays;
  const transport = projectMobileTransport(trip).legs;
  const expectedLegs = new Set(route.slice(1).map((to, index) => JSON.stringify([route[index]!.id, to.id])));
  const actualLegs = new Set(transport.map(({ from, to }) => JSON.stringify([from.id, to.id])));
  const completeConnections = route.length > 0 && expectedLegs.size === transport.length
    && [...expectedLegs].every((key) => actualLegs.has(key));
  const transfers = completeConnections ? transport.length : null;
  const overnightStops = hasKnownNights ? stays.length : null;
  return {
    tripId: trip.id, revision: trip.updatedAt, dateLabel: dates.rangeLabel, durationDays: dates.durationDays,
    overnightStops, transfers, route,
    progress: {
      days: progress(authoredDays, dates.durationDays),
      stays: progress(stays.filter(stop=>Boolean(stop.stay)).length, overnightStops),
      transport: progress(transport.filter(({ bookingState }) => bookingState === "booked" || bookingState === "marked-by-you").length, transfers),
    },
  };
}
