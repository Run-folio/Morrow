"use client";
import { useAcceptedMotionCue, acceptedCueValue } from "@/components/easyt/app-motion";
import { MotionButton } from "@/components/easyt/app-motion";
import { EntryReveal } from "@/components/easyt/app-motion";

import { transferTimingLabel } from '@/lib/easyt/transfer-timing-label';
import { builderHasUsablePlanningTransfer } from "@/lib/easyt/builder-planning-status";
import { transportAssessmentState } from "@/lib/easyt/itinerary-transport-agenda";
import { transferAssessmentForLeg, transportEvidenceMessage } from '@/lib/easyt/planning-evidence-presentation';

import { AlertTriangle, ChevronDown, ChevronUp, GripVertical, Map as MapIcon, MoreHorizontal, Route } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import TripTransportChoiceControl from "@/components/easyt/trip-transport-choice-control";
import { MorroviaSectionStatus } from "@/components/easyt/morrovia-loading-states";
import type { JourneyStop } from "@/lib/journey";
import { formatMapDuration, mapRouteLegsFromTrip } from "@/lib/easyt/map-spatial-context";
import { buildBuilderRoutePreview } from "@/lib/easyt/trip-builder-route-preview";
import { builderDestinationCards } from "@/lib/easyt/builder-map-destination-cards";
import { transferJourneyModeLabel } from "@/lib/easyt/transfer-journey";
import { formatRoadEstimateReference } from "@/lib/easyt/road-estimate-presentation";
import type { EasyTTrip, TripLeg } from "@/lib/easyt/trip";
import { flightAirportAssumptionLabel } from "@/lib/easyt/flight-airport-assumptions";
import { transportBookingForLeg } from "@/lib/easyt/booking-readiness";
import { effectiveTripLeg, tripWithEffectiveTransportChoices } from "@/lib/easyt/transport-mode-choice";
import styles from "./trip-builder.module.css";
import { useCompactBuilderRows } from "./use-compact-builder-rows";
import { completeBuilderMenuMove, useBuilderStopReorder } from "./use-builder-stop-reorder";
import { builderNightProgressLabel, type BuilderNightStatus } from "./builder-night-allocation-label";
import { tripNightsBetween } from "@/lib/easyt/night-allocation";
import {guardTripRoutingGeometry,stopGeographicPlace,validatedPlaceCoordinates} from '@/lib/easyt/geographic-binding';
import { routeEndpointForLeg } from "@/lib/easyt/trip-legs";

export type BuilderOrderSource = "drag" | "move-menu" | "route-check";

export type TripBuilderRouteWorkspaceProps = {
  canonicalTrip: EasyTTrip;
  transferAssessments?: readonly import('@/lib/easyt/planning-evidence-state').TransferAssessment[];
  routeWorkBlocked?: boolean;
  previewStopIds: readonly string[] | null;
  selectedStopId: string | null;
  lockedStopIds: readonly string[];
  fixedOrder: boolean;
  routeCheckProposalStopIds: readonly string[] | null;
  nightStatus: BuilderNightStatus;
  inlineEditor?: ReactNode;
  footerAction?: ReactNode;
  reviewControl?: ReactNode;
  nightReview?: ReactNode;
  stopReview?: (stopId: string) => ReactNode;
  legReview?: (legId: string) => ReactNode;
  onSelectStop: (stopId: string) => void;
  onPreviewOrder: (stopIds: readonly string[] | null) => void;
  onCommitOrder: (stopIds: readonly string[], source: BuilderOrderSource) => boolean | Promise<boolean>;
  onEditNights: (stopId: string, nights: number) => void;
  onAdjustNights?: (stopId: string, delta: number) => void;
  onRemoveStop: (stopId: string) => void;
  onTransportChoiceChange: (legId: string, identity: string | null) => void;
};

function mapStop(stop: EasyTTrip["stops"][number]): JourneyStop {
  return {
    id: stop.id,
    city: stop.name,
    country: stop.country,
    date: [stop.arrivalDate, stop.departureDate].filter(Boolean).join(" – "),
    coordinates: validatedPlaceCoordinates(stopGeographicPlace(stop)),
    theme: "city",
    marker: "town",
    description: `${stop.nights ?? 0} ${(stop.nights ?? 0) === 1 ? "night" : "nights"}`,
    highlights: [],
    aiPrompt: "",
  };
}

export function TripBuilderRouteWorkspace({
  canonicalTrip,
  transferAssessments,
  routeWorkBlocked = false,
  previewStopIds,
  selectedStopId,
  lockedStopIds,
  fixedOrder,
  routeCheckProposalStopIds,
  nightStatus,
  reviewControl,
  inlineEditor,
  footerAction,
  nightReview,
  stopReview,
  legReview,
  onSelectStop,
  onPreviewOrder,
  onCommitOrder,
  onEditNights,
  onAdjustNights,
  onRemoveStop,
  onTransportChoiceChange,
}: TripBuilderRouteWorkspaceProps) {
  const scopeKey = `${canonicalTrip.ownerId ?? "guest"}:${canonicalTrip.id}`;
  const currentScopeRef = useRef(scopeKey);
  currentScopeRef.current = scopeKey;
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const menuGroup = useId();
  const actionsRoot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = actionsRoot.current;
    if (!root) return;
    const openMenu = () => root.querySelector<HTMLDetailsElement>("details[data-stop-actions][open]");
    const dismissOutside = (event: Event) => {
      const open = openMenu();
      if (open && event.target instanceof Node && !open.contains(event.target)) open.open = false;
    };
    const escapeOpen = (event: KeyboardEvent) => {
      const open = openMenu();
      if (event.key !== "Escape" || event.defaultPrevented || !open) return;
      if (!(event.target instanceof Node) || (!root.contains(event.target) && event.target !== document.body)) return;
      event.preventDefault();
      open.open = false;
      open.querySelector("summary")?.focus();
    };
    document.addEventListener("keydown", escapeOpen);
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside, true);
    return () => {
      document.removeEventListener("keydown", escapeOpen);
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside, true);
      const open = openMenu();
      if (open) open.open = false;
    };
  }, [scopeKey]);
  const [mapCollapsed, setMapCollapsed] = useState(false);
  const [mapLifecycle, setMapLifecycle] = useState<"loading" | "ready" | "unavailable">("loading");
  const [JourneyPlannerMap, setJourneyPlannerMap] = useState<typeof import("@/components/journey-planner-map").JourneyPlannerMap | null>(null);
  useEffect(() => {
    let active = true;
    import("@/components/journey-planner-map").then(module => {
      if (active) setJourneyPlannerMap(() => module.JourneyPlannerMap);
    }).catch(() => {
      if (active) setMapLifecycle("unavailable");
    });
    return () => { active = false; };
  }, []);
  const preview = previewStopIds ? buildBuilderRoutePreview(canonicalTrip, previewStopIds) : null;
  const recommendedTrip = preview?.ok ? preview.trip : canonicalTrip;
  const routingTrip=guardTripRoutingGeometry(recommendedTrip);
  const presentedTrip = tripWithEffectiveTransportChoices(routingTrip);
  useCompactBuilderRows(rowRefs, presentedTrip.stops.map(stop => `${stop.id}:${stop.name}:${stop.country}`).join("|"));
  const mapStops = useMemo(() => presentedTrip.stops.map(mapStop), [presentedTrip.stops]);
  const destinationCards = useMemo(() => builderDestinationCards(presentedTrip), [presentedTrip]);
  const mapLegs = useMemo(() => mapRouteLegsFromTrip(presentedTrip), [presentedTrip]);
  const routeCheckProposal = useMemo(() => routeCheckProposalStopIds ? buildBuilderRoutePreview(canonicalTrip, routeCheckProposalStopIds) : null, [canonicalTrip, routeCheckProposalStopIds]);
  const comparisonLegs = useMemo(() => routeCheckProposal?.ok ? mapRouteLegsFromTrip(guardTripRoutingGeometry(routeCheckProposal.trip)) : [], [routeCheckProposal]);
  const locked = useMemo(() => new Set(lockedStopIds), [lockedStopIds]);
  const stopIds = useMemo(() => canonicalTrip.stops.map((stop) => stop.id), [canonicalTrip.stops]);
  const {cue,markAccepted}=useAcceptedMotionCue(scopeKey);
  const reorder = useBuilderStopReorder({
    onAcceptedMove:markAccepted,
    stopIds,
    scopeKey: `${canonicalTrip.ownerId ?? "guest"}:${canonicalTrip.id}`,
    stopLabels: Object.fromEntries(canonicalTrip.stops.map(stop => [stop.id, stop.name])),
    lockedStopIds,
    fixedOrder,
    onPreview: onPreviewOrder,
    onCommit: onCommitOrder,
  });
  const departureRecommendation = routingTrip.legs.find((leg) => leg.classification === "departure" && leg.fromStopId === presentedTrip.stops.at(-1)?.id) ?? null;
  const departureLeg = departureRecommendation ? effectiveTripLeg(routingTrip, departureRecommendation) : null;
  const departureOrigin = departureLeg ? routeEndpointForLeg(routingTrip, departureLeg, "from") : null;
  const departureEndpoint = departureLeg ? routeEndpointForLeg(routingTrip, departureLeg, "to") : null;
  const departureEvidence = departureLeg && !preview?.ok ? transferAssessmentForLeg(transferAssessments, departureLeg.id) : undefined;
  const departureAssessment = departureLeg ? transportAssessmentState(canonicalTrip, departureLeg, departureEvidence) : null;
  const departureMinutes = departureLeg?.doorToDoorMinutes ?? departureLeg?.durationMinutes ?? null;
  const airportAssumptionForLeg = (leg: TripLeg | null) => {
    if (!leg) return null;
    const fromEndpoint = routeEndpointForLeg(routingTrip, leg, "from") ?? leg.fromEndpoint;
    const toEndpoint = routeEndpointForLeg(routingTrip, leg, "to") ?? leg.toEndpoint;
    if (transportBookingForLeg(canonicalTrip, leg, fromEndpoint, toEndpoint)) return null;
    return flightAirportAssumptionLabel({ ...leg, fromEndpoint, toEndpoint }, nightStatus.language);
  };
  const departureAirportAssumption = airportAssumptionForLeg(departureLeg);
  const returnsToStart = routingTrip.brief.intent?.route
    ? routingTrip.brief.intent.route.tripType === "return_to_start"
    : (routingTrip.brief.journeyEnd ?? routingTrip.brief.intent?.journeyEnd)?.mode === "same_as_start";

  const selectStop = (stopId: string, reveal = false) => {
    onSelectStop(stopId);
    if (reveal) rowRefs.current.get(stopId)?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  return <section data-builder-reorder-surface data-builder-route-workspace className={styles.builderRouteWorkspace} aria-labelledby="builder-route-title">
    <div className={styles.builderRouteGrid}>
      <div className={styles.builderRouteList}><EntryReveal active={Boolean(nightReview || reviewControl)} selector="[data-builder-route-feedback]" />
        <h2 id="builder-route-title" className="sr-only">{nightStatus.language === "es" ? "Tu ruta" : "Your route"}</h2>
        {nightReview || reviewControl ? <div className={styles.builderRouteHeader} data-builder-route-feedback>
          {nightReview ? <div className={styles.builderRouteNightDetail} role="status">{nightReview}</div> : null}
          {reviewControl}
        </div> : null}
      <div ref={actionsRoot} className={styles.builderRouteRows} aria-label="Route stops" role="table" aria-colcount={6}>
        <div className={styles.builderRouteColumns} role="row">
          <span role="columnheader" aria-colindex={1} className="sr-only">Reorder</span>
          <span role="columnheader" aria-colindex={2}>Stop</span><span role="columnheader" aria-colindex={3}>Connection</span><span role="columnheader" aria-colindex={4}>Nights</span><span role="columnheader" aria-colindex={5}>Usable time</span>
          <span role="columnheader" aria-colindex={6} className="sr-only">Actions</span>
        </div>
        <div role="rowgroup">
          {presentedTrip.stops.map((stop, index) => {
            const recommendedLeg = routingTrip.legs.find((candidate) => candidate.toStopId === stop.id) ?? null;
            const leg = recommendedLeg ? effectiveTripLeg(routingTrip, recommendedLeg) : null;
            const evidence = leg && !preview?.ok ? transferAssessmentForLeg(transferAssessments, leg.id) : undefined;
            const assessment = leg ? transportAssessmentState(canonicalTrip, leg, evidence) : null;
            const transferMinutes = leg?.doorToDoorMinutes ?? leg?.durationMinutes ?? null;
            const airportAssumption = airportAssumptionForLeg(leg);
            // A transfer duration alone does not tell us what portion of a day is usable.
            // Only show a labelled planning estimate from the route engine's qualified loss assessment.
            const usableDays = !preview?.ok && assessment==='supported' && leg?.scheduleNeedsChecking!==true
              && leg?.confidence!=='low' && leg?.confidence!=='unknown' && typeof leg?.usableDayLoss==='number'
              && Number.isFinite(leg.usableDayLoss) && leg.usableDayLoss>=0 && leg.usableDayLoss<=1 && (stop.nights??0)>0
              ? Math.max(0,Math.round(((stop.nights??0)-leg.usableDayLoss)*4)/4):null;
            const missingTime = !stop.nights ? 'Set nights first' : !leg && index===0 ? 'Arrival time needed'
              : !leg || assessment!=='supported' ? 'Transport not confirmed' : 'Travel times needed';
            const needsNights = (stop.nights ?? 0) === 0;
            const stopNotice = stopReview?.(stop.id);
            const isLocked = fixedOrder || locked.has(stop.id);
            const isSelected = selectedStopId === stop.id;
            const isDragging = reorder.draggingId === stop.id;
            const isDropTarget = Boolean(reorder.previewIds && reorder.draggingId === stop.id);
            return <div
              key={stop.id}
              data-builder-stop-index={index} data-accepted-cue={acceptedCueValue(cue,stop.id)}
              data-builder-stop-id={stop.id}
              ref={(node) => { if (node) rowRefs.current.set(stop.id, node); else rowRefs.current.delete(stop.id); }}
              role="row"
              tabIndex={isSelected ? 0 : -1}
              aria-selected={isSelected}
              className={`${styles.builderRouteRow} ${isSelected ? styles.builderRouteRowSelected : ""} ${isDragging ? styles.builderRouteRowDragging : ""} ${isDropTarget ? styles.builderRouteDropTarget : ""}`}
              onClick={() => selectStop(stop.id)}
              onDragEnter={(event) => { event.preventDefault(); reorder.previewActiveAt(index); }}
              onDragOver={(event) => { event.preventDefault(); reorder.previewActiveAt(index); }}
              onDrop={(event) => { event.preventDefault(); reorder.drop(); }}
            >
              <div className={styles.builderRouteGripCell} role="cell" aria-colindex={1}>
                <MotionButton motion={false} type="button" className={styles.builderRouteGrip} aria-label={`Reorder ${stop.name}, stop ${index + 1}`} disabled={isLocked} {...reorder.gripProps(stop.id)}>
                  <GripVertical aria-hidden="true" />
                </MotionButton>
              </div>
              <div className={styles.builderRouteIdentity} role="cell" aria-colindex={2}><b>{index + 1}</b><span><strong data-builder-stop-name>{stop.name}</strong><small data-builder-stop-country>{stop.country}</small>{needsNights ? <small className={styles.builderRouteStopNightCue}>{nightStatus.language === "es" ? "Sin noches asignadas" : "No nights allocated"}</small> : null}{stopNotice ? <span data-builder-stop-review>{stopNotice}</span> : null}</span></div>
              <div className={styles.builderRouteTransfer} role="cell" aria-colindex={3}>
                <Route aria-hidden="true" />
                <span><strong>{leg ? `${leg.fromEndpoint?.name ? `From ${leg.fromEndpoint.name} · ` : ""}${assessment === "pending" ? (routeWorkBlocked ? "Transport checks paused" : "Checking transport options…") : assessment === "failed" || assessment === 'blocked' ? "Transport check unavailable" : transferJourneyModeLabel(leg)}` : index === 0 ? "Starts here" : "Transfer to confirm"}</strong>{(!leg && index === 0) || (assessment === "pending" && !routeWorkBlocked) ? null : <small>{assessment === "pending" ? "Timing to confirm" : evidence && (assessment === 'failed' || assessment === 'blocked') ? transportEvidenceMessage(evidence, 'en') : assessment === "failed" ? "Try checking this connection again." : leg ? `${leg.provenance === "planning_estimate" && leg.mode !== "unknown" && transferTimingLabel(leg) !== "Timing to confirm" ? "Estimated · " : ""}${transferTimingLabel(leg)}${leg.mode === "flight" && transferMinutes !== null ? " total" : ""}` : "No arrival transfer"}</small>}
                  {assessment === "unknown" && leg && leg.mode !== "unknown" && !builderHasUsablePlanningTransfer(routingTrip, leg, evidence) ? <small>Transport needs checking.</small> : null}
                  {leg?.mode === "unknown" && leg.roadEstimate ? <small>{formatRoadEstimateReference(leg.roadEstimate)}</small> : null}
                  {airportAssumption ? <small>{airportAssumption}</small> : null}
                  {recommendedLeg && !preview?.ok ? <span onClick={(event) => event.stopPropagation()}>
                    <TripTransportChoiceControl
                      trip={canonicalTrip}
                      leg={recommendedLeg}
                      onChange={(identity) => onTransportChoiceChange(recommendedLeg.id, identity)}
                    />
                  </span> : null}
                  {recommendedLeg && legReview?.(recommendedLeg.id)}
                </span>
              </div>
              <div className={styles.builderRouteNights} data-builder-nights role="cell" aria-colindex={4}>
                <span className={styles.mobileFieldLabel}>Nights</span>
                <MotionButton type="button" aria-label={`Remove one night from ${stop.name}; ${stop.nights ?? 0} nights currently`} disabled={locked.has(stop.id) || (stop.nights ?? 0) <= 0} onClick={(event) => { event.stopPropagation(); if (onAdjustNights) onAdjustNights(stop.id, -1); else onEditNights(stop.id, (stop.nights ?? 0) - 1); }}>−</MotionButton>
                <strong>{stop.nights ?? 0}</strong>
                <MotionButton type="button" aria-label={`Add one night to ${stop.name}; ${stop.nights ?? 0} nights currently`} disabled={locked.has(stop.id) || (stop.nights ?? 0) >= tripNightsBetween(canonicalTrip.startDate, canonicalTrip.endDate)} onClick={(event) => { event.stopPropagation(); if (onAdjustNights) onAdjustNights(stop.id, 1); else onEditNights(stop.id, (stop.nights ?? 0) + 1); }}>+</MotionButton>
              </div>
              <div className={styles.builderRouteUsable} data-usable-warning={!needsNights && usableDays !== null && usableDays < 1 || undefined} role="cell" aria-colindex={5}>
                <span className={styles.mobileFieldLabel}>Usable time</span>
                <strong>{usableDays === null ? missingTime : `~${usableDays} ${usableDays === 1 ? "day" : "days"}`}</strong>
                {!needsNights && usableDays !== null && usableDays < 1 ? <AlertTriangle aria-label="Compressed stop" /> : null}
              </div>
              <div className={styles.builderRouteActionsCell} role="cell" aria-colindex={6}>
                <details data-stop-actions name={menuGroup} className={styles.builderRouteActions} onClick={(event) => event.stopPropagation()}>
                  <summary aria-label={presentedTrip.stops.filter(item=>item.name===stop.name).length>1?`Actions for ${stop.name}, stop ${index+1}`:`Actions for ${stop.name}`}><MoreHorizontal aria-hidden="true" /></summary>
                  <div>
                    <dl className={styles.builderStopFacts}><dt>Country</dt><dd>{stop.country || "To confirm"}</dd><dt>Usable time</dt><dd>{usableDays === null ? missingTime : `~${usableDays} ${usableDays === 1 ? "day" : "days"}`}</dd></dl>
                    {reorder.canMoveFromMenu(stop.id, index - 1) && <MotionButton type="button" onClick={(event) => { return completeBuilderMenuMove(event.currentTarget, () => reorder.moveFromMenu(stop.id, index - 1), () => currentScopeRef.current === scopeKey); }}>Move earlier</MotionButton>}
                    {reorder.canMoveFromMenu(stop.id, index + 1) && <MotionButton type="button" onClick={(event) => { return completeBuilderMenuMove(event.currentTarget, () => reorder.moveFromMenu(stop.id, index + 1), () => currentScopeRef.current === scopeKey); }}>Move later</MotionButton>}
                    <MotionButton type="button" disabled={locked.has(stop.id)} onClick={(event) => { const menu = event.currentTarget.closest("details"); if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); } onRemoveStop(stop.id); }}>Remove stop</MotionButton>
                  </div>
                </details>
              </div>
            </div>;
          })}
          {departureRecommendation && departureLeg && departureEndpoint?.name.trim() && departureEndpoint.kind !== "stop" ? <div
            role="row"
            className={styles.builderRouteRow}
            data-builder-endpoint-leg-id={departureLeg.id}
          >
            <div className={styles.builderRouteGripCell} role="cell" aria-colindex={1} />
            <div className={styles.builderRouteIdentity} role="cell" aria-colindex={2}><span>
              <small>{returnsToStart ? "Return" : "Finish"}</small>
              <strong>{departureEndpoint.name}</strong>
              <small>{departureEndpoint.country}</small>
            </span></div>
            <div className={styles.builderRouteTransfer} role="cell" aria-colindex={3}>
              <Route aria-hidden="true" />
              <span>
                <strong>{departureOrigin?.name ? `From ${departureOrigin.name} · ` : ""}{departureAssessment === "pending" ? (routeWorkBlocked ? "Transport checks paused" : "Checking transport options…") : departureAssessment === "failed" || departureAssessment === "blocked" ? "Transport check unavailable" : transferJourneyModeLabel(departureLeg)}</strong>
                {departureAssessment === "pending" && !routeWorkBlocked ? null : <small>{departureAssessment === "pending" ? "Timing to confirm" : departureEvidence && (departureAssessment === "failed" || departureAssessment === "blocked") ? transportEvidenceMessage(departureEvidence, "en") : departureAssessment === "failed" ? "Try checking this connection again." : `${departureLeg.provenance === "planning_estimate" && departureLeg.mode !== "unknown" && transferTimingLabel(departureLeg) !== "Timing to confirm" ? "Estimated · " : ""}${transferTimingLabel(departureLeg)}${departureLeg.mode === "flight" && departureMinutes !== null ? " total" : ""}`}</small>}
                {departureAssessment === "unknown" && departureLeg.mode !== "unknown" && !builderHasUsablePlanningTransfer(routingTrip, departureLeg, departureEvidence) ? <small>Transport needs checking.</small> : null}
                {departureLeg.mode === "unknown" && departureLeg.roadEstimate ? <small>{formatRoadEstimateReference(departureLeg.roadEstimate)}</small> : null}
                {departureAirportAssumption ? <small>{departureAirportAssumption}</small> : null}
                {!preview?.ok ? <TripTransportChoiceControl trip={canonicalTrip} leg={departureRecommendation} onChange={(identity) => onTransportChoiceChange(departureRecommendation.id, identity)} /> : null}
                {legReview?.(departureRecommendation.id)}
              </span>
            </div>
            <div className={styles.builderRouteNights} role="cell" aria-colindex={4} aria-label="Not an overnight stop">—</div>
            <div className={styles.builderRouteUsable} role="cell" aria-colindex={5} aria-label="Not an overnight stop">—</div>
            <div className={styles.builderRouteActionsCell} role="cell" aria-colindex={6} />
          </div> : null}
          {inlineEditor?<div role="row"><div role="cell" aria-colindex={1} aria-colspan={6}>{inlineEditor}</div></div>:null}
          <div className={styles.builderRouteNightProgress} data-builder-night-progress role="row">
            <div role="cell" aria-colindex={1} aria-colspan={6}>
              <span role="status" aria-live="polite" aria-atomic="true">{builderNightProgressLabel(nightStatus)}</span>
              {footerAction}
            </div>
          </div>
        </div>
      </div>
      </div>

      <section className={styles.builderRouteMap} aria-label="Route map" data-map-lifecycle={mapLifecycle}>
        <MotionButton type="button" className={styles.builderRouteMapToggle} aria-expanded={!mapCollapsed} onClick={() => setMapCollapsed((current) => !current)}>
          <MapIcon aria-hidden="true" />
          {mapCollapsed ? "Show map" : "Collapse map"}
          {mapCollapsed ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
        </MotionButton>
        <div className={styles.builderRouteMapBody} hidden={mapCollapsed}>
          {mapLifecycle === "unavailable" ? <div className={styles.builderRouteMapFallback} role="status">
            <MapIcon aria-hidden="true" />
            <strong>Route map unavailable</strong>
            <span>The route list still works, and you can continue building your trip.</span>
          </div> : JourneyPlannerMap ? <JourneyPlannerMap
            stops={mapStops}
            legs={mapLegs}
            comparisonLegs={comparisonLegs}
            comparisonLabel={routeCheckProposal?.ok ? "Morrovia's proposed route order" : undefined}
            onLifecycleChange={setMapLifecycle}
            selectedId={selectedStopId ?? ""}
            featuredStopId={selectedStopId ?? undefined}
            destinationCards={destinationCards}
            destinationSelectionTone="action"
            plannerPins={[]}
            focusCoordinates={null}
            draftPinCoordinates={null}
            pinPlacementMode={false}
            overviewMode
            surface={{ variant: "embedded", interaction: "pan-zoom" }}
            cameraSafeEdge={54}
            onMapPinDrop={() => undefined}
            onPlannerPinSelect={() => undefined}
            onSelect={(stopId) => selectStop(stopId, true)}
          /> : <MorroviaSectionStatus compact title="Opening route map" detail="The route list remains available." />}
        </div>
      </section>
    </div>

    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{reorder.announcement || (reorder.draggingId ? `Moving ${canonicalTrip.stops.find(stop => stop.id === reorder.draggingId)?.name ?? "stop"} to position ${(reorder.previewIds ?? stopIds).indexOf(reorder.draggingId) + 1}. Use arrow keys, then Enter to apply; Escape to cancel.` : "")}</p>
  </section>;
}
