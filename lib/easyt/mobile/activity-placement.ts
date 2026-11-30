import { itineraryIdeaForActivityInventory, type ActivityInventoryItem } from "../activity-inventory.ts";
import { sameIdeaTitle, scheduleItineraryIdea } from "../itinerary-ideas.ts";
import { personalPlanDayIsCurrent } from "../personal-plans.ts";
import { isGooglePlaceReferenceIdea, type EasyTTrip, type ItineraryIdea, type GooglePlaceReferenceIdea, type LegacyItineraryIdea, type PlanItem } from "../trip.ts";
import { mobileActivitySearchTarget, projectMobileActivityResults } from "./activity-inventory.ts";

export type MobileViatorPlacement = {
  operationId: string;
  intentDigest: string;
  expectedRevision: string;
  dayId: string;
  stopId: string;
  date: string;
  /** Only an eligible, authenticated server-issued listing; null leaves read-only replay available. */
  item: ActivityInventoryItem | null;
};
export type MobileViatorIdea = LegacyItineraryIdea & { provider: "viator"; providerProductId: string; source: "live-provider-inventory"; mobilePlacementOperationId: string };
export type MobileViatorReceipt = { operationId: string; intentDigest: string; ideaId: string; productId: string };
export type MobileViatorConflict = "operation-conflict" | "revision-changed" | "day-changed" | "schema-changed"
  | "selection-expired" | "invalid-selection" | "already-planned" | "other-day" | "identity-conflict" | "title-conflict"
  | "superseded" | "trip-archived" | "calendar-sync-conflict";
export type MobileViatorPlacementResult =
  | { outcome: "added" | "already-saved"; operationId: string; trip: EasyTTrip; idea: MobileViatorIdea }
  | { outcome: "not-found" }
  | { outcome: "conflict"; reason: MobileViatorConflict };

const conflict = (reason: MobileViatorConflict) => ({ outcome: "conflict" as const, reason });
const operationIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digestPattern = /^[a-f0-9]{64}$/;
export function validMobileViatorOperation(input: MobileViatorPlacement) {
  return typeof input.operationId === "string" && input.operationId.length === 36 && operationIdPattern.test(input.operationId)
    && typeof input.intentDigest === "string" && input.intentDigest.length === 64 && digestPattern.test(input.intentDigest);
}

export function prepareMobileViatorPlacement(trip: EasyTTrip, choice: MobileViatorPlacement):
  { outcome: "ready"; trip: EasyTTrip; idea: MobileViatorIdea; originalDay: PlanItem; nextDay: PlanItem }
  | { outcome: "conflict"; reason: MobileViatorConflict } {
  if (!validMobileViatorOperation(choice)) return conflict("operation-conflict");
  if (trip.status === "archived") return conflict("trip-archived");
  const target = mobileActivitySearchTarget(trip, choice);
  if (target.status !== "ready") return conflict(target.status === "identity-required" ? "invalid-selection" : target.status);
  if (!choice.item) return conflict("selection-expired");

  const canonicalPlaceId = target.input.destination.canonicalPlaceId;
  const card = projectMobileActivityResults([choice.item], canonicalPlaceId)[0];
  if (!card || card.id.trim() !== card.id) return conflict("invalid-selection");
  // Persist only approved listing fields. Provider destination IDs, purchase
  // links, claimed availability and client-authored values never enter this path.
  const selected: ActivityInventoryItem = {
    provider: "viator", source: "viator", providerProductId: card.id, title: card.title,
    destination: { canonicalPlaceId, label: card.searchArea },
    provenance: { kind: "live_provider_search", provider: "viator", checkedAt: card.checkedAt },
    ...(card.description ? { description: card.description } : {}), ...(card.image ? { image: card.image } : {}),
    ...(card.duration ? { duration: card.duration } : {}), ...(card.indicativePrice ? { price: card.indicativePrice } : {}),
    ...(card.rating !== undefined ? { rating: card.rating } : {}), ...(card.reviewCount !== undefined ? { reviewCount: card.reviewCount } : {}),
  };
  const generated = itineraryIdeaForActivityInventory(choice.stopId, selected);
  const ideas = trip.brief.itineraryIdeas ?? [];
  const matching = ideas.filter((idea): idea is LegacyItineraryIdea => !isGooglePlaceReferenceIdea(idea)
    && idea.stopId === choice.stopId && idea.provider === "viator" && idea.providerProductId === card.id);
  if (matching.length > 1) return conflict("identity-conflict");
  const existing = matching[0];
  if (existing?.dayId) return conflict(existing.dayId === choice.dayId ? "already-planned" : "other-day");
  const id = existing?.id ?? generated.id;
  if (!id || id.length > 600 || ideas.some((idea) => idea.id === id && idea !== existing)) return conflict("identity-conflict");

  // The shared coordinate-less scheduler tracks its text in notes and custom
  // activities. Never make its later remove-by-title eat an independent note.
  const originalDay = trip.planItems.find(({ id }) => id === choice.dayId)!;
  const sameCalendarRows = trip.planItems.filter(({ dayNumber }) => dayNumber === originalDay.dayNumber);
  const dayIds = new Set(sameCalendarRows.map(({ id }) => id));
  const sameTitle = (title: string) => sameIdeaTitle(title, generated.title);
  if ((trip.brief.customActivities?.[originalDay.dayNumber] ?? []).some(sameTitle)
    || sameCalendarRows.some((day) => day.notes.some(sameTitle))
    || ideas.some((idea) => !isGooglePlaceReferenceIdea(idea) && Boolean(idea.dayId && dayIds.has(idea.dayId)) && sameTitle(idea.title))) {
    return conflict("title-conflict");
  }

  const marked = { ...generated, id, mobilePlacementOperationId: choice.operationId };
  const next = scheduleItineraryIdea(trip, marked, choice.dayId, null);
  const idea = next.brief.itineraryIdeas?.find((record) => record.id === id);
  const nextDay = next.planItems.find(({ id }) => id === choice.dayId);
  if (next === trip || !idea || isGooglePlaceReferenceIdea(idea) || !nextDay || idea.dayId !== choice.dayId
    || idea.provider !== "viator" || idea.providerProductId !== card.id || idea.source !== "live-provider-inventory"
    || idea.dayPart !== null || !("mobilePlacementOperationId" in idea) || idea.mobilePlacementOperationId !== choice.operationId) {
    return conflict("identity-conflict");
  }
  // Do not persist a partial projection if the shared scheduler evolves.
  if (next.planItems.length !== trip.planItems.length || next.planItems.some((row, index) => row.id !== choice.dayId && row !== trip.planItems[index])
    || nextDay.notes.length !== originalDay.notes.length + 1 || nextDay.notes.at(-1) !== idea.title
    || originalDay.notes.some((note, index) => note !== nextDay.notes[index])) return conflict("calendar-sync-conflict");
  return { outcome: "ready", trip: next, idea: idea as MobileViatorIdea, originalDay, nextDay };
}

/** An old command can only acknowledge a still-live exact occurrence. This never invokes the scheduler. */
export function replayMobileViatorPlacement(trip: EasyTTrip, choice: MobileViatorPlacement, receipt: MobileViatorReceipt):
  Extract<MobileViatorPlacementResult, { outcome: "conflict" }> |
  { outcome: "already-saved"; operationId: string; trip: EasyTTrip; idea: MobileViatorIdea } {
  if (!validMobileViatorOperation(choice) || receipt.operationId !== choice.operationId || receipt.intentDigest !== choice.intentDigest) {
    return conflict("operation-conflict");
  }
  if (!personalPlanDayIsCurrent(trip, choice)) return conflict("day-changed");
  const ideas = trip.brief.itineraryIdeas ?? [];
  const candidates = ideas.filter((idea) => idea.id === receipt.ideaId);
  const idea = candidates[0];
  if (candidates.length !== 1 || !idea || isGooglePlaceReferenceIdea(idea)
    || idea.provider !== "viator" || idea.source !== "live-provider-inventory" || idea.providerProductId !== receipt.productId
    || idea.placeId !== `viator:${receipt.productId}` || idea.dayId !== choice.dayId || idea.stopId !== choice.stopId || idea.dayPart !== null
    || !("mobilePlacementOperationId" in idea) || idea.mobilePlacementOperationId !== receipt.operationId) return conflict("superseded");
  return { outcome: "already-saved", operationId: receipt.operationId, trip, idea: idea as MobileViatorIdea };
}

/** This operation marker has meaning only on the original owner's cloud trip. */
export function withoutMobileViatorOperationMarkers(trip: EasyTTrip): EasyTTrip {
  let changed = false;
  const strip = (idea: ItineraryIdea | GooglePlaceReferenceIdea) => {
    if (!("mobilePlacementOperationId" in idea)) return idea;
    const { mobilePlacementOperationId: _marker, ...copy } = idea;
    changed = true;
    return copy;
  };
  const itineraryIdeas = trip.brief.itineraryIdeas?.map(strip);
  const retained = trip.brief.retainedAuthoredContent;
  const entries = retained?.entries.map((entry) => ({ ...entry, itineraryIdeas: entry.itineraryIdeas.map(strip) }));
  if (!changed) return trip;
  return { ...trip, brief: { ...trip.brief, ...(itineraryIdeas ? { itineraryIdeas } : {}),
    ...(retained && entries ? { retainedAuthoredContent: { ...retained, entries } } : {}) } };
}
