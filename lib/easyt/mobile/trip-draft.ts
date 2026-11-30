import { tripFromBuilder, defaultTripIntent, type BuilderTripInput, type EasyTTrip } from "../trip.ts";
import { projectBuilderCalendar } from "../trip-builder-calendar.ts";

const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
const tripId = /^trip-[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const day = 86_400_000;

function row(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function label(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const result = value.trim();
  return result && result.length <= max && !/[\u0000-\u001f]/.test(result) ? result : null;
}
function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || !dateFormat.test(value)) return null;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value && parsed.getUTCFullYear() >= 2000 && parsed.getUTCFullYear() <= 2100 ? value : null;
}

export function createMobileTripDraft(value: unknown): EasyTTrip | null {
  const input = row(value);
  if (!input || typeof input.id !== "string" || !tripId.test(input.id)) return null;
  const id = input.id, startDate = isoDate(input.startDate), endDate = isoDate(input.endDate), travellers = input.travellers;
  if (!startDate || !endDate || typeof travellers !== "number" || !Number.isInteger(travellers) || travellers < 1 || travellers > 16) return null;
  const durationNights = (+new Date(endDate) - +new Date(startDate)) / day;
  if (durationNights < 1 || durationNights > 365 || !Array.isArray(input.stops) || input.stops.length < 1 || input.stops.length > 24) return null;

  const stops: BuilderTripInput["stops"] = [];
  const nightAllocations: Record<string, number> = {};
  for (const raw of input.stops) {
    const stop = row(raw);
    if (!stop) return null;
    const name = label(stop.name, 120), country = label(stop.country, 80), canonicalPlaceId = label(stop.canonicalPlaceId, 160);
    const countryCode = label(stop.countryCode, 2), region = label(stop.region, 120), providerId = label(stop.providerId, 160);
    const coords = stop.coordinates, nights = stop.nights;
    if (!name || !country || !canonicalPlaceId || typeof nights !== "number" || !Number.isInteger(nights) || nights < 0 || nights > durationNights ||
      !Array.isArray(coords) || coords.length !== 2 || coords.some((n) => typeof n !== "number" || !Number.isFinite(n)) ||
      Math.abs(coords[0]) > 180 || Math.abs(coords[1]) > 90) return null;
    // The selected stop is one route occurrence. Its place identity is not an occurrence ID.
    const occurrencePrefix = `${id}-stop-`;
    const occurrenceId = stop.occurrenceId === undefined ? `${occurrencePrefix}${stops.length + 1}` : stop.occurrenceId;
    if (typeof occurrenceId !== "string" || !occurrenceId.startsWith(occurrencePrefix) ||
      !/^[a-z0-9-]{1,40}$/i.test(occurrenceId.slice(occurrencePrefix.length)) || Object.hasOwn(nightAllocations, occurrenceId)) return null;
    stops.push({ id: occurrenceId, name, country, canonicalPlaceId,
      ...(countryCode && /^[A-Za-z]{2}$/.test(countryCode) ? { countryCode: countryCode.toUpperCase() } : {}),
      ...(region ? { region } : {}), ...(providerId ? { providerId } : {}), coordinates: [coords[0], coords[1]] });
    nightAllocations[occurrenceId] = nights;
  }
  if (Object.values(nightAllocations).reduce((sum, n) => sum + n, 0) !== durationNights) return null;
  const intent = defaultTripIntent({ travellers, durationDays: durationNights + 1, stopIds: stops.map((s) => s.id), budgetSensitivity: "mid", pace: "balanced" });
  const trip = tripFromBuilder({ id, stops, startDate, endDate, origin: "", picks: {}, mustDo: "", pace: "slow", hotels: "few", budget: "mid", draft: [], nightAllocations, manualNightStopIds: Object.keys(nightAllocations), intent });
  return projectBuilderCalendar(trip, trip).trip;
}
