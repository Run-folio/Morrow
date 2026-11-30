import { itineraryTransportAgenda, transportPresentationState, unmatchedTravellerTransportBookings } from "../itinerary-transport-agenda.ts";
import { transferJourneyModeLabel } from "../transfer-journey.ts";
import { transferTimingLabel } from "../transfer-timing-label.ts";
import { isPassengerServiceLeg, transportBookingMarkedByTraveller } from "../transport-booking.ts";
import type { EasyTTrip } from "../trip.ts";
import { mobileTransportMarkScope } from "./transport-mark.ts";

/** Overview and the Map can refer to the same occurrence IDs as Transport.
 * This is a read model, not proof of a schedule, provider purchase, or a writable document. */
export function projectMobileTransport(trip: EasyTTrip, canMark = false) {
  // The canonical engine retains an unnamed origin placeholder for open-ended drafts.
  // It is not a connection the traveller specified.
  const agenda = itineraryTransportAgenda(trip);
  const legs = agenda.filter(({ from, to }) => from.name.trim() && to.name.trim()).map((item) => {
    const { leg, from, to, date, dayNumber } = item;
    const timing = leg.mode === "unknown" || !((leg.doorToDoorMinutes ?? leg.durationMinutes ?? 0) > 0)
      ? null : transferTimingLabel(leg, "total", "") || null;
    const bookingState = item.bookingMismatch ? "route-changed"
      : transportBookingMarkedByTraveller(item.manualBooking) ? "marked-by-you"
      : item.booking?.type === "transport" ? "booked"
      : isPassengerServiceLeg(leg) ? "not-booked" : "not-applicable";
    return {
      id: leg.id,
      from: { id: from.id, name: from.name },
      to: { id: to.id, name: to.name },
      date, dayNumber, mode: leg.mode, modeLabel: transferJourneyModeLabel(leg),
      timing,
      // A booked leg may still only have a planning estimate, never a verified schedule by inference.
      timingState: timing ? transportPresentationState(leg) : "needs-checking" as const,
      bookingState,
      ...(canMark && bookingState === "not-booked" && mobileTransportMarkScope(trip, item, agenda) ? { canMark: true as const } : {}),
    };
  });
  return { tripId: trip.id, revision: trip.updatedAt, legs, unmatchedBookingCount: unmatchedTravellerTransportBookings(trip).length };
}
