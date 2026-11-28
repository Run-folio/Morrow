import type { EasyTTrip, TripStop } from "./trip.ts";
import { accommodationDatesReady, manualStayVisitKey } from "./accommodation.ts";
import { shortlistedStays, stayShortlistDestinationKey } from "./trip-starter.ts";

// Editorial pilot verified against official property pages; not Stay22 inventory.
const limaStays = [
  { id: "morrovia-lima-ibis-larco", name: "ibis Lima Larco Miraflores", area: "Miraflores",
    url: "https://all.accor.com/hotel/6971/index.en.shtml" },
  { id: "morrovia-lima-casa-andina-premium", name: "Casa Andina Premium Miraflores", area: "Miraflores",
    url: "https://www.casa-andina.com/en/destinations/miraflores/hotels/casa-andina-premium-miraflores?lang=en" },
] as const;

export function curatedStaysForStop(stop: TripStop): ReadonlyArray<typeof limaStays[number]> {
  const lima = stop.country.trim().toLowerCase() === "peru" &&
    (stop.canonicalPlaceId ? stop.canonicalPlaceId === "lima" : stop.name.trim().toLowerCase() === "lima");
  return lima && (stop.nights ?? 0) > 0 ? limaStays : [];
}

export function curatedStayById(id: string) {
  return limaStays.find(item => item.id === id);
}

/** Save an unbooked choice using the canonical shortlist, not the bookings array. */
export function saveCuratedStayForVisit(trip: EasyTTrip, stopId: string, expectedVisit: string, propertyId: string): EasyTTrip {
  const stop = trip.stops.find(item => item.id === stopId);
  if (!stop || manualStayVisitKey(trip, stopId) !== expectedVisit || !accommodationDatesReady(stop, trip)) return trip;
  const hotel = curatedStaysForStop(stop).find(item => item.id === propertyId);
  if (!hotel || shortlistedStays(trip).some(item => item.stopId === stopId && item.placeId === propertyId)) return trip;
  return {...trip, brief: {...trip.brief, stayShortlist: [...(trip.brief.stayShortlist ?? []), {
    stopId, destinationKey: stayShortlistDestinationKey(stop), placeId: hotel.id, provider: "morrovia-curated", name: hotel.name,
  }]}};
}
