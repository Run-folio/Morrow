import { googlePlaceReferenceIdeas, type EasyTTrip, type TripBooking, type TripStop } from "./trip.ts";
import type { JourneyLocalPlace } from "./local-place.ts";
import { mappedPlacePinId } from "./map-place-itinerary.ts";
import { stableStopDateRange } from "./trip-facts.ts";
import { parseIsoDate } from "./trip-lifecycle.ts";

/**
 * Shared derived accommodation state. A saved stay remains a booking already
 * held on the canonical trip document; UI surfaces must not maintain a second
 * completion model.
 */
export function overnightAccommodationStops(trip: EasyTTrip): TripStop[] {
  return trip.stops.filter((stop) => (stop.nights ?? 0) > 0);
}

export function accommodationDatesReady(stop: TripStop, trip?: Pick<EasyTTrip, "startDate" | "endDate">): boolean {
  if (trip) return Boolean(stableStopDateRange(stop, trip));
  const arrival = parseIsoDate(stop.arrivalDate);
  const departure = parseIsoDate(stop.departureDate);
  return Boolean(arrival && departure && departure.getTime() > arrival.getTime());
}

export function stayBookingForStop(trip: EasyTTrip, stop: TripStop): TripBooking | undefined {
  const datesReady = accommodationDatesReady(stop);
  const stopName = stop.name.trim().toLocaleLowerCase();
  const stays = (trip.brief.bookings ?? []).filter((booking) => booking.type === "stay");
  const exact = stays.find((booking) => booking.id === `stay-${stop.id}`);
  if (exact) return exact;
  const dated = stays.find((booking) => datesReady && parseIsoDate(booking.date) !== null && booking.date! >= stop.arrivalDate! && booking.date! < stop.departureDate!);
  if (dated) return dated;
  const repeatedDestination = trip.stops.filter((candidate) => candidate.name.trim().toLocaleLowerCase() === stopName).length > 1;
  return repeatedDestination || !stopName
    ? undefined
    : stays.find((booking) => booking.title.toLocaleLowerCase().includes(stopName));
}

export function accommodationProgress(trip: EasyTTrip) {
  const stops = overnightAccommodationStops(trip);
  const sortedCount = stops.filter((stop) => Boolean(stayBookingForStop(trip, stop))).length;
  const datesReadyCount = stops.filter((stop) => accommodationDatesReady(stop, trip)).length;
  return {
    stops,
    sortedCount,
    datesReadyCount,
    complete: stops.length > 0 && sortedCount === stops.length && datesReadyCount === stops.length,
  };
}

/** Saved Google stay references are choices to inspect, never booked accommodation. */
export function savedGoogleStayReferencesForStop(trip: EasyTTrip, stopId: string) {
  return googlePlaceReferenceIdeas(trip.brief.itineraryIdeas)
    .filter((idea) => idea.stopId === stopId && idea.category === "stay");
}

export type StayBookingDraft = {
  title: string;
  confirmation?: string;
  url?: string;
  location?: string;
};

/** Canonical add/edit boundary shared by stay surfaces; no completion flag is stored. */
export function upsertStayBooking(trip: EasyTTrip, stopId: string, draft: StayBookingDraft): EasyTTrip {
  const stop = trip.stops.find((candidate) => candidate.id === stopId);
  const title = draft.title.trim().replace(/\s+/g, " ");
  if (!stop || !title) return trip;
  const existing = stayBookingForStop(trip, stop);
  const booking: TripBooking = {
    ...existing,
    id: `stay-${stop.id}`,
    type: "stay",
    title,
    date: stop.arrivalDate,
    confirmation: draft.confirmation === undefined ? existing?.confirmation ?? null : draft.confirmation.trim() || null,
    url: draft.url === undefined ? existing?.url ?? null : draft.url.trim() || null,
    location: draft.location === undefined ? existing?.location ?? null : draft.location.trim() || null,
  };
  return {
    ...trip,
    brief: {
      ...trip.brief,
      bookings: [...(trip.brief.bookings ?? []).filter((candidate) => candidate.id !== booking.id && candidate.id !== existing?.id), booking],
    },
  };
}

/** Identity of the overnight visit shown by the manual booking form, not a provider property ID. */
export function manualStayVisitKey(trip: EasyTTrip, stopId: string): string | null {
  const stop = trip.stops.find(item => item.id === stopId && (item.nights ?? 0) > 0);
  if (!stop) return null;
  return JSON.stringify([trip.ownerId, trip.id, stop.id, stop.name, stop.country, stop.canonicalPlaceId,
    stop.providerId, stop.latitude, stop.longitude, stop.arrivalDate, stop.departureDate, stop.nights, trip.startDate, trip.endDate]);
}

/** Traveller explicitly reports an external booking. Never infer a booking, edit an
 * existing record, or adopt a legacy date/name match on return from a partner. */
export function recordBookedStayForVisit(trip: EasyTTrip, stopId: string, expectedVisit: string, title: string): EasyTTrip {
  const stop = trip.stops.find(item => item.id === stopId);
  if (!stop || manualStayVisitKey(trip, stopId) !== expectedVisit || !title.trim() || title.length > 160
    || stayBookingForStop(trip, stop) || trip.brief.bookings?.some(item => item.id === `stay-${stopId}`)) return trip;
  return upsertStayBooking(trip, stopId, {title});
}

export function removeStayBooking(trip: EasyTTrip, stopId: string): EasyTTrip {
  const stop = trip.stops.find((candidate) => candidate.id === stopId);
  if (!stop || !stayBookingForStop(trip, stop)) return trip;
  const existing = stayBookingForStop(trip, stop)!;
  return { ...trip, brief: { ...trip.brief, bookings: (trip.brief.bookings ?? []).filter((candidate) => candidate.id !== existing.id) } };
}

/** Save a mapped property to its stop without turning accommodation into a daypart activity. */
export function selectMappedStayForStop(trip: EasyTTrip, stopId: string, place: JourneyLocalPlace): EasyTTrip {
  const stop = trip.stops.find((candidate) => candidate.id === stopId);
  const firstDay = trip.planItems.filter((day) => day.stopId === stopId).sort((left, right) => left.dayNumber - right.dayNumber)[0];
  if (!stop || !firstDay) return trip;
  const withBooking = upsertStayBooking(trip, stopId, { title: place.name, location: place.address });
  const pinId = mappedPlacePinId(firstDay.dayNumber, "stay", place);
  const stopDays = new Set(trip.planItems.filter((day) => day.stopId === stopId).map((day) => day.dayNumber));
  const retainedPins = (withBooking.brief.mapPins ?? []).filter((pin) => pin.category !== "stay" || !stopDays.has(pin.dayNumber) || pin.id === pinId);
  if (retainedPins.some((pin) => pin.id === pinId) && retainedPins.length === (withBooking.brief.mapPins ?? []).length) return withBooking;
  return {
    ...withBooking,
    brief: {
      ...withBooking.brief,
      mapPins: [...retainedPins.filter((pin) => pin.id !== pinId), {
        id: pinId,
        title: place.name,
        category: "stay",
        dayNumber: firstDay.dayNumber,
        longitude: place.coordinates[0],
        latitude: place.coordinates[1],
      }],
    },
  };
}

/** A saved map choice is editable from the comparison list. A separately
 * recorded or imported stay belongs to booking management, even without a reference. */
export function isPlannedMappedStay(trip: EasyTTrip, stop: TripStop) {
  const booking = stayBookingForStop(trip, stop);
  if (!booking || booking.id !== `stay-${stop.id}` || booking.confirmation || booking.importDetails || booking.url) return false;
  const days = new Set(trip.planItems.filter(day => day.stopId === stop.id).map(day => day.dayNumber));
  return (trip.brief.mapPins ?? []).some(pin => pin.category === "stay" && days.has(pin.dayNumber) && pin.title === booking.title);
}

export function planMappedStayForStop(trip: EasyTTrip, stopId: string, place: JourneyLocalPlace) {
  const stop = trip.stops.find(item => item.id === stopId);
  if (!stop || (stayBookingForStop(trip, stop) && !isPlannedMappedStay(trip, stop))) return trip;
  return selectMappedStayForStop(trip, stopId, place);
}

export function clearPlannedMappedStayForStop(trip: EasyTTrip, stopId: string, place: JourneyLocalPlace) {
  const stop = trip.stops.find(item => item.id === stopId);
  if (!stop || !isPlannedMappedStay(trip, stop)) return trip;
  const days = new Set(trip.planItems.filter(day => day.stopId === stopId).map(day => day.dayNumber));
  const booking = stayBookingForStop(trip, stop);
  if (booking?.title !== place.name || !(trip.brief.mapPins ?? []).some(pin =>
    pin.category === "stay" && days.has(pin.dayNumber) && pin.title === place.name
    && Math.abs(pin.longitude - place.coordinates[0]) < 0.00001 && Math.abs(pin.latitude - place.coordinates[1]) < 0.00001
  )) return trip;
  return removeMappedStayForStop(trip, stopId, place);
}

export function removeMappedStayForStop(trip: EasyTTrip, stopId: string, place?: JourneyLocalPlace): EasyTTrip {
  const stopDays = new Set(trip.planItems.filter((day) => day.stopId === stopId).map((day) => day.dayNumber));
  const withoutBooking = removeStayBooking(trip, stopId);
  const normalizedName = place?.name.trim().toLocaleLowerCase();
  return {
    ...withoutBooking,
    brief: {
      ...withoutBooking.brief,
      mapPins: (withoutBooking.brief.mapPins ?? []).filter((pin) => !(
        pin.category === "stay"
        && stopDays.has(pin.dayNumber)
        && (!normalizedName || pin.title.trim().toLocaleLowerCase() === normalizedName)
      )),
    },
  };
}
