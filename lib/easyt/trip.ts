import { prepareTripDocumentForWrite } from "./trip-document.ts";
import { routeIntentFromHandoff } from "./trip-route-intent.ts";
import { type RouteIntelligenceAssessment, type RoutePlanningConstraints } from "./planner.ts";
import type { NightAllocationResult } from "./night-allocation.ts";
import { reconcileCuratedRouteKnowledge, type CuratedRouteKnowledge } from "./curated-route-knowledge.ts";
import { mergeStructuredTripBrief, routeConstraintsFromStructuredTripBrief, routePreferencesFromStructuredBrief, type StructuredTripBrief } from "./structured-trip-brief.ts";
import { buildCanonicalTripLegs } from "./trip-legs.ts";
import { normalizeJourneyEnd } from "./journey-endpoints.ts";
import { geographicInputKey } from './geographic-binding.ts';
import { normalizeTripInterests, type TripInterest } from "./trip-interest.ts";
import type { FixedCommitmentPlace, FixedCommitmentType } from "./fixed-commitment.ts";
import { generatedTripTitle } from "./trip-display.ts";

export const EASYT_TRIP_SCHEMA_VERSION = 2 as const;

export type TripStatus = "draft" | "planned" | "archived";
export type TripPace = "slow" | "full";
export type HotelChanges = "few" | "some";
export type BudgetBand = "value" | "mid" | "high";

export type TripIntentPace = "relaxed" | "balanced" | "packed";
export type TripTransportMode = "flight" | "train" | "drive";
export type FixedTripCommitment = {
  id: string;
  label: string;
  date?: string;
  commitmentType?: FixedCommitmentType;
  place?: FixedCommitmentPlace;
  stopId?: string;
  sourceMentionId?: string;
  fixedNights?: number;
};
export type JourneyEndpointPlace = {
  name: string;
  canonicalPlaceId?: string;
  country?: string;
  region?: string;
  administrativeHierarchy?: string[];
  providerId?: string;
  coordinates?: [number, number];
  geographicBinding?: GeographicBinding;
};
/** Accepted entity semantics bound to the authoritative owner's current input. */
export type GeographicBinding = {
  version: 1;
  source: "catalog" | "provider";
  canonicalPlaceId?: string;
  providerId?: string;
  placeType: string;
  country: string;
  routability: string;
  inputKey: string;
};
export type JourneyEndSelection =
  | { mode: "unknown" }
  | { mode: "same_as_start" }
  | { mode: "explicit"; place: JourneyEndpointPlace };

export type DestinationIntent = {
  id: string;
  sourceText: string;
  kind: "overnight_place" | "planning_area";
  selectedPlace: JourneyEndpointPlace | null;
  resolution: "pending" | "resolved" | "needs_base" | "ambiguous" | "unresolved" | "unavailable";
  requestedNights: number | null;
  routeMembership: "required" | "optional";
  stopIds: string[];
};

export type RouteIntent = {
  version: 1;
  origin: JourneyEndpointPlace | null;
  tripType: "return_to_start" | "one_way" | "unknown_legacy";
  journeyEnd: JourneyEndSelection;
  destinations: DestinationIntent[];
  orderAuthority: "optimizable" | "explicit" | "manual" | "legacy_preserved";
  explicitIntentIds: string[] | null;
  orderedStopIds: string[];
  projectionInputKey: string | null;
};

/**
 * The durable, structured counterpart to a traveller's free-form brief.
 * `hardConstraints` are never discarded when the plan is reshaped; preferences
 * guide trade-offs where the route has room to adapt.
 */
export type TripIntent = {
  version: 1 | 2;
  route?: RouteIntent;
  travellers: number;
  /** Journey-level routing context. Absence on legacy documents means unknown. */
  journeyEnd?: JourneyEndSelection;
  timing: { flexibility: "fixed" | "flexible"; durationDays: number };
  hardConstraints: {
    originRequired: boolean;
    mustSeeStopIds: string[];
    optionalStopIds: string[];
    fixedCommitments: FixedTripCommitment[];
    avoidDriving: boolean;
  };
  preferences: {
    budgetSensitivity: BudgetBand;
    transportModes: TripTransportMode[];
    pace: TripIntentPace;
    interests: TripInterest[];
    dislikes: string[];
  };
};

export function defaultTripIntent(input: Partial<Omit<TripIntent, "version" | "hardConstraints" | "preferences" | "timing">> & {
  durationDays?: number;
  stopIds?: string[];
  budgetSensitivity?: BudgetBand;
  pace?: TripIntentPace;
} = {}): TripIntent {
  return {
    version: 1,
    travellers: Math.max(1, Math.min(12, Math.round(input.travellers ?? 2))),
    ...(input.journeyEnd === undefined ? {} : { journeyEnd: normalizeJourneyEnd(input.journeyEnd) }),
    timing: { flexibility: "fixed", durationDays: Math.max(1, Math.round(input.durationDays ?? 7)) },
    hardConstraints: { originRequired: true, mustSeeStopIds: input.stopIds ?? [], optionalStopIds: [], fixedCommitments: [], avoidDriving: false },
    preferences: { budgetSensitivity: input.budgetSensitivity ?? "mid", transportModes: ["flight", "train"], pace: input.pace ?? "balanced", interests: [], dislikes: [] },
  };
}

export function tripIntentForTrip(trip: Pick<EasyTTrip, "startDate" | "endDate" | "stops" | "travellers" | "brief">): TripIntent {
  const durationDays = Math.max(1, Math.round((+new Date(`${trip.endDate}T00:00:00`) - +new Date(`${trip.startDate}T00:00:00`)) / 86400000) + 1);
  const fallback = defaultTripIntent({
    travellers: trip.travellers,
    durationDays,
    stopIds: trip.stops.map((stop) => stop.id),
    budgetSensitivity: trip.brief.budgetBand,
    pace: trip.brief.pace === "full" ? "packed" : "relaxed",
  });
  const saved = trip.brief.intent;
  const hasCompatibleSavedIntent = saved?.version === 1 || saved?.version === 2;
  const compatible = !saved || !hasCompatibleSavedIntent ? fallback : {
    ...fallback,
    ...saved,
    travellers: Math.max(1, Math.min(12, Math.round(saved.travellers || fallback.travellers))),
    timing: { ...fallback.timing, ...saved.timing, durationDays },
    hardConstraints: { ...fallback.hardConstraints, ...saved.hardConstraints, mustSeeStopIds: saved.hardConstraints?.mustSeeStopIds ?? fallback.hardConstraints.mustSeeStopIds, optionalStopIds: saved.hardConstraints?.optionalStopIds ?? [], fixedCommitments: saved.hardConstraints?.fixedCommitments ?? [] },
    preferences: { ...fallback.preferences, ...saved.preferences, transportModes: saved.version === 2 ? saved.preferences?.transportModes ?? fallback.preferences.transportModes : saved.preferences?.transportModes?.length ? saved.preferences.transportModes : fallback.preferences.transportModes, interests: normalizeTripInterests(saved.preferences?.interests), dislikes: saved.preferences?.dislikes ?? [] },
  };
  const savedJourneyEnd = trip.brief.journeyEnd ?? compatible.journeyEnd;
  if (compatible.version === 2) delete compatible.journeyEnd;
  else if (savedJourneyEnd !== undefined) compatible.journeyEnd = normalizeJourneyEnd(savedJourneyEnd);
  const structured = trip.brief.structuredBrief;
  // The accepted v2 document owns current decisions; capture remains source evidence.
  if (compatible.version === 2 || !structured) return compatible;
  const routePreferences = routePreferencesFromStructuredBrief(structured);
  const fixedCommitments = fixedTripCommitmentsFromStructuredBrief(structured);
  return {
    ...compatible,
    travellers: structured.travellers?.value ?? compatible.travellers,
    hardConstraints: {
      ...compatible.hardConstraints,
      avoidDriving: routePreferences.avoidDriving,
      mustSeeStopIds: structured.mustVisit.map((destination) => destination.id).filter((id): id is string => Boolean(id)),
      fixedCommitments: fixedCommitments.length ? fixedCommitments : compatible.hardConstraints.fixedCommitments,
    },
    preferences: {
      ...compatible.preferences,
      transportModes: routePreferences.transportModes.length ? routePreferences.transportModes : compatible.preferences.transportModes,
      pace: structured.pace?.value ?? compatible.preferences.pace,
      interests: hasCompatibleSavedIntent
        ? compatible.preferences.interests
        : normalizeTripInterests(structured.interests.map((interest) => interest.value)),
      budgetSensitivity: structured.budget?.value ?? compatible.preferences.budgetSensitivity,
    },
  };
}

export function fixedTripCommitmentsFromStructuredBrief(brief: StructuredTripBrief): FixedTripCommitment[] {
  return brief.hardConstraints.flatMap((constraint) => constraint.type === "fixed-commitment"
    ? [{
        id: constraint.sourceMentionId ? `source-night:${constraint.sourceMentionId}` : `structured-${constraint.date ?? "open"}-${constraint.value.toLocaleLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        label: constraint.value,
        date: constraint.date,
        commitmentType: constraint.commitmentType,
        place: constraint.place,
        stopId: constraint.stopId,
        ...(constraint.sourceMentionId ? { sourceMentionId: constraint.sourceMentionId } : {}),
        fixedNights: constraint.fixedNights,
      }]
    : []);
}

export type TripStop = {
  id: string;
  order: number;
  name: string;
  country: string;
  /** Stable geographic identity; route-stop `id` remains operational only. */
  canonicalPlaceId?: string;
  countryCode?: string;
  region?: string;
  /** Verified administrative names retained with the selected settlement. */
  administrativeHierarchy?: string[];
  providerId?: string;
  geographicBinding?: GeographicBinding;
  latitude: number | null;
  longitude: number | null;
  arrivalDate: string | null;
  departureDate: string | null;
  nights: number | null;
};

export type TripTransferMode = "flight" | "train" | "road" | "ferry" | "walk" | "mixed" | "unknown";

export type TransferSegment = {
  id: string;
  mode: Exclude<TripTransferMode, "mixed">;
  fromEndpoint: CanonicalRouteEndpoint;
  toEndpoint: CanonicalRouteEndpoint;
  distanceKm: number | null;
  durationMinutes: number | null;
  provider: string | null;
  provenance: TripLegProvenance;
  confidence: "high" | "medium" | "low" | "unknown";
  scheduleNeedsChecking: boolean;
  routeGeometry?: Array<[number, number]>;
};

export type TripLeg = {
  id: string;
  fromStopId: string;
  toStopId: string;
  /** Journey-level summary. `mixed` is backed by two or more canonical segments. */
  mode: TripTransferMode;
  distanceKm: number | null;
  durationMinutes: number | null;
  provider: string | null;
  routeMetadata: Record<string, unknown>;
  /** Durable endpoint snapshots let the origin participate without becoming an overnight stop. */
  fromEndpoint?: CanonicalRouteEndpoint;
  toEndpoint?: CanonicalRouteEndpoint;
  classification?: TripLegClassification;
  straightLineDistanceKm?: number | null;
  routedDistanceKm?: number | null;
  headlineMinutes?: number | null;
  doorToDoorMinutes?: number | null;
  usableDayLoss?: number | null;
  provenance?: TripLegProvenance;
  confidence?: "high" | "medium" | "low" | "unknown";
  scheduleNeedsChecking?: boolean;
  warnings?: string[];
  /** A driving route reference kept separate from the selected transport mode. */
  roadEstimate?: RoadEstimateReference;
  /** Optional canonical route path as GeoJSON-order [longitude, latitude] points. */
  routeGeometry?: Array<[number, number]>;
  /** Optional segment detail; legacy single-mode legs remain valid without it. */
  segments?: TransferSegment[];
};

export type RoadEstimateReference = {
  provider: "openrouteservice";
  profile: "driving-car";
  provenance: "routed";
  checkedAt: string;
  distanceKm: number;
  durationMinutes: number;
  confidence: "medium";
  routeGeometry: Array<[number, number]>;
  attribution: string;
  warnings: string[];
};

export type CanonicalRouteEndpoint = {
  kind: "origin" | "stop" | "end" | "gateway";
  id: string;
  name: string;
  country?: string;
  canonicalPlaceId?: string;
  providerId?: string;
  geographicBinding?: GeographicBinding;
  coordinates: [number, number] | null;
};

export type TripLegClassification = "arrival" | "international" | "intercity" | "local" | "departure";
export type TripLegProvenance = "provider" | "canonical_schedule" | "routing_engine" | "planning_estimate" | "unknown";

export type PlanItem = {
  id: string;
  stopId: string;
  dayNumber: number;
  date: string;
  type: "arrival" | "activity" | "food" | "stay" | "transport" | "open";
  title: string;
  reason: string;
  notes: string[];
  /** Generated day prose, distinct from the editable activity rows in `notes`. */
  contextNotes?: string[];
  /** Optional broad scheduling intent aligned by index with `notes`. */
  noteDayParts?: Array<ItineraryDayPart | null>;
  startsAt: string | null;
  endsAt: string | null;
  bookingUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  image?: string | null;
  sourceUrl?: string | null;
};

export type ItineraryDayPart = "morning" | "midday" | "afternoon" | "evening";

export type GooglePlaceReference = {
  provider: "google";
  placeId: string;
  /** Resolution freshness only; no Google place facts are retained. */
  lastResolvedAt?: string;
};

export type GooglePlaceReferenceIdea = {
  id: string;
  source: "google-place-reference";
  stopId: string;
  category: "activity" | "restaurant" | "stay";
  providerReference: GooglePlaceReference;
  dayId?: string;
  dayPart?: ItineraryDayPart | null;
  userNote?: string;
};

export type LegacyItineraryIdea = {
  /** Stable identity for this traveller choice, independent of its day. */
  id: string;
  stopId: string;
  placeId: string;
  title: string;
  category: "restaurant" | "activity";
  /** Missing when a live inventory product has no trustworthy physical coordinates. */
  coordinates?: [number, number];
  image?: string;
  sourceUrl?: string;
  /** Discovery context retained when the suggestion becomes part of the itinerary. */
  area?: string;
  placeType?: string;
  description?: string;
  source: "destination-highlight" | "personalised-recommendation" | "live-provider-inventory" | "traveller-visit-intent";
  /** Links an itinerary activity back to the traveller's durable place mention. */
  explicitVisitMentionId?: string;
  reasons: Array<"destination-significance" | "interest-relevance">;
  provider?: "viator";
  providerProductId?: string;
  providerMetadata?: {
    rating?: number;
    reviewCount?: number;
    duration?: { fixedMinutes?: number; fromMinutes?: number; toMinutes?: number };
    price?: { amount: number; currency: string };
    provenance: { kind: "live_provider_search"; provider: "viator"; checkedAt: string };
  };
  /** Missing means deliberately saved for later; fake days are never used. */
  dayId?: string;
  /** Explicit broad scheduling intent; null means planned on a day but not slotted. */
  dayPart?: ItineraryDayPart | null;
  /** Optional traveller/provider-authored local clock time. Never inferred. */
  startsAt?: string;
};

export type ItineraryIdea = LegacyItineraryIdea;

export function isGooglePlaceReferenceIdea(idea: ItineraryIdea | GooglePlaceReferenceIdea): idea is GooglePlaceReferenceIdea {
  return idea.source === "google-place-reference";
}

/** Legacy projections may only consume entries with locally owned presentation facts. */
export function legacyItineraryIdeas(ideas: ReadonlyArray<ItineraryIdea | GooglePlaceReferenceIdea> | undefined): ItineraryIdea[] {
  return (ideas ?? []).filter((idea): idea is ItineraryIdea => !isGooglePlaceReferenceIdea(idea));
}

export function googlePlaceReferenceIdeas(ideas: ReadonlyArray<ItineraryIdea | GooglePlaceReferenceIdea> | undefined): GooglePlaceReferenceIdea[] {
  return (ideas ?? []).filter(isGooglePlaceReferenceIdea);
}

export type TripRecommendation = {
  id: string;
  rule: string;
  severity: "info" | "warning" | "critical";
  message: string;
  evidence: string;
  affectedDays: number[];
  confidence: "high" | "medium";
  checkedAt: string;
  proposedChange: Record<string, unknown> | null;
  status: "open" | "applied" | "dismissed";
};

export type TripChange = {
  id: string;
  recommendationId: string;
  action: "apply" | "undo";
  summary: string;
  changedAt: string;
};

/** A traveller-authored local-time plan; binding stays immutable if its calendar day later changes. */
export type PersonalPlan = {
  id: string;
  dayId: string;
  stopId: string;
  date: string;
  title: string;
  startsAt: string;
  location: string;
  notes: string;
};

export type TripBrief = {
  retainedAuthoredContent?: { version: 1; entries: RetainedAuthoredStopContent[] };
  /** Next calendar-slot generation; Undo/consumption never reuse retired IDs. */
  builderCalendarGeneration?: number;
  origin: string;
  /** Preview end date awaiting the traveller's explicit duration choice. */
  endDateIsSuggestion?: boolean;
  /** Traveller-authored identity. Null explicitly opts back into the generated destination title. */
  customTitle?: string | null;
  originCoordinates?: [number, number];
  originCanonicalPlaceId?: string;
  originCountry?: string;
  originProviderId?: string;
  /** Final journey endpoint. Missing on legacy trips is intentionally unknown. */
  journeyEnd?: JourneyEndSelection;
  /** Public editorial route used as the starting point, when one exists. */
  sourceRouteKey?: string;
  /** Reviewed route evidence retained from Route Detail into the editable trip. */
  curatedRoute?: CuratedRouteKnowledge;
  mustDo: string;
  pace: TripPace;
  hotelChanges: HotelChanges;
  budgetBand: BudgetBand;
  /** How the traveller-facing budget was chosen. Missing on legacy trips. */
  budgetPreference?: TripBudgetPreference;
  selectedPlaces: Record<string, string[]>;
  dayAllocations?: Record<string, number>;
  /** Traveller-facing stay nights, stored separately from legacy calendar-day allocations. */
  nightAllocations?: Record<string, number>;
  /** Stable stop identities whose night counts were explicitly edited by the traveller. */
  manualNightStopIds?: string[];
  /** Night-native allocation metadata. Older trips keep using dayAllocations. */
  nightAllocation?: NightAllocationResult;
  /** Traveller-authored notes kept with a single calendar day. */
  dayNotes?: Record<number, string[]>;
  /** Only traveller-authored itinerary rows are editable; generated suggestions remain read-only. */
  customActivities?: Record<number, string[]>;
  /** Server-owned records. A missing day/stop binding does not delete or move a plan. */
  personalPlans?: PersonalPlan[];
  /** Canonical stop-bound discovery choices, whether saved or assigned to a day. */
  itineraryIdeas?: Array<ItineraryIdea | GooglePlaceReferenceIdea>;
  /** First-build invitation, bound to this trip so a clone cannot inherit eligibility. */
  tripStarter?: { version: 1; tripId: string; state: "pending" | "dismissed" };
  /** Unbooked stay options; never used as selected stays or booking confirmations. */
  stayShortlist?: Array<{ stopId: string; destinationKey: string; placeId: string; provider: "openstreetmap" | "booking-demand" | "morrovia-curated"; name: string }>;

  /** Pins are intentionally lightweight: they are part of the editable map, not a separate places database. */
  mapPins?: PlannerMapPin[];
  /** Lightweight traveller-entered confirmations, separate from planning suggestions. */
  bookings?: TripBooking[];
  /** A compact pre-departure checklist for the mobile trip view. */
  checklist?: TripChecklistItem[];
  /** The original route intent, retained so a saved plan can be audited later. */
  capturedIntent?: TripCapturedIntent;
  /** The lightweight route and time assessment shown while this plan was made. */
  routeAssessment?: RouteIntelligenceAssessment;
  /** Structured constraints and preferences, retained independently of free text. */
  intent?: TripIntent;
  /** Canonical normalized traveller intent used at the route-planning boundary. */
  structuredBrief?: StructuredTripBrief;
  /** Stops or arrival dates a traveller has explicitly protected while editing. */
  scheduleLocks?: TripScheduleLocks;
  /** A non-destructive record of consequences from the latest schedule cascade. */
  cascadeStatus?: TripCascadeStatus;
  /** The traveller's explicit choice where Morrovia presented meaningful alternatives. */
  decisionSelections?: TripDecisionSelections;
  /** Optional flight-search preferences; never canonical routing or booking evidence. */
  flightSearchAirportsByLeg?: Record<string, import("./flight-search-airport-choice.ts").FlightSearchAirportPreference>;
};

export type TripBudgetPreference = {
  source: "explicit" | "capture" | "profile" | "fallback" | "cleared";
  value?: BudgetBand;
};

export type TripScheduleLocks = {
  stopIds: string[];
  arrivalDates: Record<string, string>;
};

export type RouteReconciliationScope = {
  legIds: string[]; scheduleStopIds: string[]; recommendationStopIds: string[];
  endpointChanged: boolean; routeAssessment: boolean;
};
export type TripRouteReconciliation = {
  version: 1; inputKey: string;
  residual: Array<{ kind: "leg" | "schedule" | "recommendation" | "endpoint" | "assessment";
    targetId: string; basisKey: string; phase: "pending" | "failed" | "conflict";
    reason?: "unavailable" | "invalid-bindings" | "protected-date" }>;
};
export type RetainedAuthoredStopContent = {
  /** Absent in existing version1 removed-stop snapshots. */
  sourceKind?: "removed_stop" | "retired_day";
  id: string; sourceStop: TripStop; sourceIntentIds: string[];
  days: Array<{ sourceDay: PlanItem; dayNotes?: string[]; customActivities?: string[] }>;
  itineraryIdeas: Array<ItineraryIdea | GooglePlaceReferenceIdea>; mapPins: PlannerMapPin[];
};
export type TripCascadeStatus = {
  routeReconciliation?: TripRouteReconciliation;
  conflicts: string[];
  affectedBookingIds: string[];
  affectedPlanItemCount: number;
};

export type TripDecisionSelections = {
  routeOrder?: "entered" | "recommended";
  transportByLeg: Record<string, TripTransportDecisionSelection>;
};

export type TripLegTransportChoice = {
  /** Deterministic evidence identity, never a candidate array position. */
  identity: string;
  candidateId: string;
  mode: TripTransferMode;
  evidence: string;
  fromEndpointId: string;
  toEndpointId: string;
};

/** String values are retained for documents created by the legacy Map choice UI. */
export type TripTransportDecisionSelection =
  | string
  | TripLegTransportChoice;

export type TripCapturedIntent = {
  originalBrief: string;
  parserVersion?: string;
  regions: string[];
  routeHints: string[];
  mentions: Array<{
    sourceText: string;
    canonicalName: string;
    canonicalPlaceId?: string;
    placeType?: import("./place-intelligence.ts").PlaceType;
    role: "origin" | "stop" | "end";
    order: number;
    status: "resolved" | "unresolved";
    intent?: "place" | "landmark";
    country?: string;
  }>;
};

export type PlannerPinCategory = "restaurant" | "stay" | "activity" | "transport" | "custom";

export type PlannerMapPin = {
  id: string;
  title: string;
  category: PlannerPinCategory;
  dayNumber: number;
  latitude: number;
  longitude: number;
};

export type TripBooking = {
  id: string;
  type: "stay" | "transport" | "reservation" | "other";
  title: string;
  date: string | null;
  /** Optional provider-neutral end date for a confirmed multi-day booking. */
  endDate?: string | null;
  confirmation: string | null;
  url: string | null;
  /** Traveller-confirmed location text when a booking is tied to a place. */
  location?: string | null;
  /** Unstructured traveller notes retained without promoting them to facts. */
  notes?: string[];
  /** Explicit transport facts only; null means the source did not say. */
  transportDetails?: {
    mode: "flight" | "train" | "road" | "ferry" | null;
    from: string;
    to: string;
  };
  /** Exact route occurrence for a traveller's manual Transport workspace mark. */
  transportLegBinding?: {
    version: 1;
    legId: string;
    mode: TripTransferMode;
    fromEndpointId: string;
    toEndpointId: string;
    fromLabel: string;
    toLabel: string;
  };
  /** Explicit unmark keeps this record and its optional details for later. */
  travellerMarkedBooked?: boolean;
  /** Android declaration receipt identity, scoped to the original owned trip. */
  mobileTransportMarkOperationId?: string;
  /** The exact saved planning date approved by the traveller, not a supplier schedule. */
  mobileTransportDepartureDate?: string;
  /** Provenance for an explicitly confirmed provider-neutral import. */
  importDetails?: {
    candidateId: string;
    fingerprint: string;
    sources: Array<"calendar" | "forwarded_email">;
    provider: string | null;
    endDate: string | null;
    location: string | null;
    confidence: "high" | "medium" | "low";
  };
};

export type TripChecklistItem = {
  id: string;
  label: string;
  complete: boolean;
  /** Explicit traveller declaration; not needed is distinct from completion or provider verification. */
  resolution?: "not-needed";
};

export type EasyTTrip = {
  schemaVersion: 1 | 2;
  id: string;
  ownerId: string | null;
  title: string;
  status: TripStatus;
  /** Retained only while archived so restore returns the trip to its prior planning state. */
  archivedFromStatus?: Exclude<TripStatus, "archived">;
  startDate: string;
  endDate: string;
  travellers: number;
  currency: string;
  brief: TripBrief;
  stops: TripStop[];
  legs: TripLeg[];
  planItems: PlanItem[];
  recommendations: TripRecommendation[];
  changeHistory?: TripChange[];
  createdAt: string;
  updatedAt: string;
};

export type CanonicalEasyTTrip = EasyTTrip & {
  schemaVersion: 2;
  brief: TripBrief & {
    intent: Omit<TripIntent, "version" | "journeyEnd" | "route"> & { version: 2; route: RouteIntent };
  };
};

export type BuilderDay = {
  number: string;
  date: string;
  stopId?: string;
  destination: string;
  title: string;
  reason: string;
  items: string[];
  contextNotes?: string[];
  type?: "arrival" | "activity" | "open";
  placeTitle?: string;
  coordinates?: [number, number];
};

export type BuilderTripInput = {
  routeIntent?: RouteIntent;
  id: string;
  sourceRouteKey?: string;
  curatedRoute?: CuratedRouteKnowledge;
  origin: string;
  originCanonicalPlaceId?: string;
  originCountry?: string;
  originProviderId?: string;
  journeyEnd?: JourneyEndSelection;
  stops: Array<{ id: string; name: string; country: string; canonicalPlaceId?: string; countryCode?: string; region?: string; administrativeHierarchy?: string[]; providerId?: string; geographicBinding?:GeographicBinding; coordinates?: [number, number]; intent?: "place" | "landmark"; locality?: string }>;
  startDate: string;
  endDate: string;
  endDateIsSuggestion?: boolean;
  picks: Record<string, string[]>;
  mustDo: string;
  pace: TripPace;
  hotels: HotelChanges;
  budget: BudgetBand;
  budgetPreference?: TripBudgetPreference;
  dayAllocations?: Record<string, number>;
  nightAllocations?: Record<string, number>;
  manualNightStopIds?: string[];
  nightAllocation?: NightAllocationResult;
  draft: BuilderDay[];
  placeDetails?: Record<string, Array<{ title: string; coordinates?: [number, number]; image?: string; sourceUrl?: string }>>;
  originCoordinates?: [number, number];
  createdAt?: string;
  status?: Exclude<TripStatus, "archived">;
  capturedIntent?: TripCapturedIntent;
  routeAssessment?: RouteIntelligenceAssessment;
  intent?: TripIntent;
  structuredBrief?: StructuredTripBrief;
  scheduleLocks?: TripScheduleLocks;
  decisionSelections?: TripDecisionSelections;
};

const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

export function tripFromBuilder(input: BuilderTripInput): CanonicalEasyTTrip {
  const now = new Date().toISOString();
  const fallbackIntent = defaultTripIntent({
    travellers: 2,
    durationDays: Math.max(1, Math.round((+new Date(`${input.endDate}T00:00:00`) - +new Date(`${input.startDate}T00:00:00`)) / 86400000) + 1),
    stopIds: input.stops.map((stop) => stop.id),
    budgetSensitivity: input.budget,
    pace: input.pace === "full" ? "packed" : "relaxed",
  });
  const suppliedIntent = input.intent ?? fallbackIntent;
  const priorRoute = input.routeIntent ?? suppliedIntent.route;
  const suppliedJourneyEnd = input.journeyEnd ?? priorRoute?.journeyEnd ?? suppliedIntent.journeyEnd;
  const canonicalInterests = normalizeTripInterests(input.intent?.preferences.interests
    ?? input.structuredBrief?.interests.map((interest) => interest.value));
  const canonicalIntent: TripIntent = {
    ...suppliedIntent,
    ...(suppliedJourneyEnd === undefined ? {} : { journeyEnd: normalizeJourneyEnd(suppliedJourneyEnd) }),
    preferences: { ...suppliedIntent.preferences, interests: canonicalInterests },
  };
  const canonicalStructuredBrief = input.structuredBrief
    ? mergeStructuredTripBrief(input.structuredBrief, { interests: canonicalInterests })
    : undefined;
  const structuredRouteConstraints: RoutePlanningConstraints = input.structuredBrief
    ? routeConstraintsFromStructuredTripBrief(input.structuredBrief, input.stops.map((stop) => stop.id))
    : {};
  const avoidDriving = Boolean(structuredRouteConstraints.avoidDriving || input.intent?.hardConstraints.avoidDriving);
  const legConstraints: RoutePlanningConstraints = {
    ...structuredRouteConstraints,
    avoidDriving,
    excludedTransportModes: avoidDriving ? ["road"] : structuredRouteConstraints.excludedTransportModes,
  };
  const nativeAllocations = input.nightAllocations
    ?? (input.nightAllocation?.state !== "conflict" ? input.nightAllocation?.allocations : undefined);
  const nightNative = Boolean(nativeAllocations);
  let dayOffset = 0;
  const stops = input.stops.map((stop, order) => {
    const allocation = Math.max(1, input.dayAllocations?.[stop.id] ?? 1);
    const nights = nightNative
      ? Math.max(0, nativeAllocations?.[stop.id] ?? 0)
      : Math.max(0, allocation - 1);
    const arrival = new Date(`${input.startDate}T00:00:00Z`);
    arrival.setUTCDate(arrival.getUTCDate() + dayOffset);
    const departure = new Date(arrival);
    departure.setUTCDate(departure.getUTCDate() + (nightNative ? nights : allocation));
    dayOffset += nightNative ? nights : allocation;
    return {
      id: stop.id,
      name: stop.name,
      country: stop.country,
      canonicalPlaceId: stop.canonicalPlaceId,
      countryCode: stop.countryCode,
      region: stop.region,
      ...(stop.administrativeHierarchy?.length ? { administrativeHierarchy: [...stop.administrativeHierarchy] } : {}),
      providerId: stop.providerId,
      ...(stop.geographicBinding===undefined?{}:{geographicBinding:stop.geographicBinding}),
      order,
      latitude: stop.coordinates?.[1] ?? null,
      longitude: stop.coordinates?.[0] ?? null,
      arrivalDate: arrival.toISOString().slice(0, 10),
      departureDate: departure.toISOString().slice(0, 10),
      nights,
    };
  });
  const curatedRoute = reconcileCuratedRouteKnowledge(input.curatedRoute, stops.map((stop) => stop.id));

  const stopById = new Map(stops.map((stop) => [stop.id, stop]));
  const stopByName = new Map(stops.map((stop) => [stop.name, stop]));
  const planItems = input.draft.map((day, index): PlanItem => {
    // Generated days identify an occurrence, not merely a destination name.
    // Keep name matching only for older drafts that predate occurrence IDs.
    const stop = day.stopId ? stopById.get(day.stopId) : stopByName.get(day.destination) ?? stops[0];
    const date = new Date(`${input.startDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + index);
    const mappedPlace = input.placeDetails?.[stop?.id ?? ""]?.find((place) => place.title === (day.placeTitle ?? day.title));
    return {
      id: `${input.id}-day-${index + 1}-${slug(day.title) || "plan"}`,
      stopId: stop?.id ?? "unassigned",
      dayNumber: index + 1,
      date: date.toISOString().slice(0, 10),
      type: day.type ?? (day.title.toLowerCase().startsWith("arrive") || day.title.toLowerCase().startsWith("travel") ? "arrival" : day.title.toLowerCase().includes("open") ? "open" : "activity"),
      title: day.title,
      reason: day.reason,
      notes: day.items,
      ...(day.contextNotes?.length ? { contextNotes: day.contextNotes } : {}),
      startsAt: null,
      endsAt: null,
      bookingUrl: null,
      latitude: day.coordinates?.[1] ?? mappedPlace?.coordinates?.[1] ?? stop?.latitude ?? null,
      longitude: day.coordinates?.[0] ?? mappedPlace?.coordinates?.[0] ?? stop?.longitude ?? null,
      image: mappedPlace?.image ?? null,
      sourceUrl: mappedPlace?.sourceUrl ?? null,
    };
  });

  const origin: JourneyEndpointPlace | null = input.origin.trim() ? {
    name: input.origin,
    ...(input.originCanonicalPlaceId !== undefined ? { canonicalPlaceId: input.originCanonicalPlaceId } : {}),
    ...(input.originCountry !== undefined ? { country: input.originCountry } : {}),
    ...(input.originProviderId !== undefined ? { providerId: input.originProviderId } : {}),
    ...(input.originCoordinates !== undefined ? { coordinates: input.originCoordinates } : {}),
  } : null;
  if (origin && priorRoute?.origin?.geographicBinding !== undefined && geographicInputKey(origin) === geographicInputKey(priorRoute.origin)) {
    origin.geographicBinding = structuredClone(priorRoute.origin.geographicBinding);
  }
  const trip: EasyTTrip = {
    schemaVersion: EASYT_TRIP_SCHEMA_VERSION,
    id: input.id,
    ownerId: null,
    title: generatedTripTitle(stops),
    status: input.status ?? "draft",
    startDate: input.startDate,
    endDate: input.endDate,
    travellers: canonicalIntent.travellers,
    currency: "GBP",
    brief: {
      origin: input.origin,
      customTitle: null,
      endDateIsSuggestion: input.endDateIsSuggestion,
      originCoordinates: input.originCoordinates,
      originCanonicalPlaceId: input.originCanonicalPlaceId,
      originCountry: input.originCountry,
      originProviderId: input.originProviderId,
      journeyEnd: canonicalIntent.journeyEnd,
      sourceRouteKey: input.sourceRouteKey,
      curatedRoute,
      mustDo: input.mustDo,
      pace: input.pace,
      hotelChanges: input.hotels,
      budgetBand: input.budget,
      budgetPreference: input.budgetPreference,
      selectedPlaces: input.picks,
      dayAllocations: input.dayAllocations,
      nightAllocations: input.nightAllocations,
      manualNightStopIds: input.manualNightStopIds,
      nightAllocation: input.nightAllocation,
      capturedIntent: input.capturedIntent,
      routeAssessment: input.routeAssessment,
      scheduleLocks: input.scheduleLocks ?? { stopIds: [], arrivalDates: {} },
      decisionSelections: input.decisionSelections ?? { transportByLeg: {} },
      intent: canonicalIntent,
      structuredBrief: canonicalStructuredBrief,
    },
    stops,
    legs: buildCanonicalTripLegs({
      tripId: input.id,
      origin: {
        name: input.origin,
        country: input.originCountry,
        canonicalPlaceId: input.originCanonicalPlaceId,
        providerId: input.originProviderId,
        ...(origin?.geographicBinding === undefined ? {} : { geographicBinding: origin.geographicBinding }),
        coordinates: input.originCoordinates ?? null,
      },
      journeyEnd: canonicalIntent.journeyEnd,
      stops,
      constraints: legConstraints,
      curatedRoute,
    }),
    planItems,
    recommendations: [],
    createdAt: input.createdAt ?? now,
    updatedAt: now,
  };
  const journeyEnd = normalizeJourneyEnd(suppliedJourneyEnd);
  const route = routeIntentFromHandoff({
    ...input, brief: input.mustDo, structuredBrief: canonicalStructuredBrief,
    ...(priorRoute ? { routeIntent: { ...priorRoute, origin, journeyEnd,
      tripType: journeyEnd.mode === "same_as_start" ? "return_to_start" : journeyEnd.mode === "explicit" ? "one_way" : priorRoute.tripType === "one_way" ? "one_way" : "unknown_legacy" } } : {}),
  }, stops);
  for (const destination of route.destinations) {
    if (destination.kind === "overnight_place" && destination.stopIds.length === 1
      && input.manualNightStopIds?.includes(destination.stopIds[0]!)) destination.requestedNights = stops.find(stop => stop.id === destination.stopIds[0])?.nights ?? destination.requestedNights;
    destination.routeMembership = destination.stopIds.length && destination.stopIds.every(id => canonicalIntent.hardConstraints.optionalStopIds.includes(id)) ? "optional" : destination.routeMembership;
  }
  const { journeyEnd: _legacyEnd, ...intent } = canonicalIntent;
  return prepareTripDocumentForWrite({ ...trip, brief: { ...trip.brief, intent: { ...intent, version: 2, route: { ...route, origin } } } });
}

export function isEasyTTrip(value: unknown): value is EasyTTrip {
  if (!value || typeof value !== "object") return false;
  const trip = value as Partial<EasyTTrip>;
  return (trip.schemaVersion === 1 || trip.schemaVersion === 2)
    && typeof trip.id === "string"
    && typeof trip.startDate === "string"
    && typeof trip.endDate === "string"
    && Array.isArray(trip.stops)
    && Array.isArray(trip.planItems);
}
