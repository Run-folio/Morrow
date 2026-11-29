"use client";

import { useWorkspaceOrientationTarget } from "./workspace-orientation";

import { EntryReveal } from "@/components/easyt/app-motion";

import { CalendarDays, Check, MapPin, Star, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { trackEvent } from "@/lib/analytics";
import { JourneyLocalFinder, type JourneyLocalFinderInitialState, type JourneyLocalFinderRenderState, type JourneyLocalPlace } from "@/components/journey-local-finder";
import { MorroviaMapPreview } from "./morrovia-map-preview";
import { JourneyPlannerMap } from "@/components/journey-planner-map";
import { JourneyRouteStopTrack, type JourneyPlannerStripStop } from "@/components/journey-planner-strip";
import { getCurrentPartnerAction } from "@/lib/easyt/booking-readiness";
import { clearPlannedMappedStayForStop, isPlannedMappedStay, savedGoogleStayReferencesForStop, planMappedStayForStop, stayBookingForStop } from "@/lib/easyt/accommodation";
import { hasBookingLiveInformation } from "@/lib/easyt/local-place";
import { mapResultForLocalPlace, mapResultHandoffForLocalPlace, mapResultSelectionId } from "@/lib/easyt/map-result-selection";
import { recommendationDetailForStayResult } from "@/lib/easyt/recommendation-detail";
import { routeTimelineStopsForTrip } from "@/lib/easyt/route-timeline";
import { shortlistedStays } from "@/lib/easyt/trip-starter";
import { stayHandoffDetails, stayIsSelected, stayWorkspaceContext, type StayWorkspaceContext } from "@/lib/easyt/stay-workspace";
import type { EasyTTrip } from "@/lib/easyt/trip";
import { mapWorkspaceHref, stayWorkspaceHref, tripBuilderHref } from "@/lib/easyt/trip-workspace-links";
import TripStayHandoff from "./trip-stay-handoff";
import { EasyTButton, EasyTLinkButton, EasyTField, EasyTSelect, EasyTSegmentedControl } from "./easyt-controls";
import ItineraryItemDetail from "./itinerary-item-detail";
import { MorroviaBriefNotice, MorroviaContentDialog, MorroviaStatusBanner } from "./morrovia-feedback";
import { MorroviaSectionStatus, MorroviaSkeleton } from "./morrovia-loading-states";
import workspaceHeading from "./trip-workspace-heading.module.css";
import { useTripShellMutation } from "./trip-shell-client";
import { useMobileTripWorkspace } from "./trip-mobile-sheet";
import styles from "./trip-stay-workspace.module.css";
import TripStayShortlist from "./trip-stay-shortlist";
import Stay22TesterPreview, { useStay22TesterAffiliateId } from "./stay22-tester-preview";
import Stay22SaveToTrip from "./stay22-save-to-trip";
import Stay22BookedStay from "./stay22-booked-stay";
import TripStay22Pilot from "./trip-stay22-pilot";

export type TripStayWorkspaceProps = {
  trip: EasyTTrip;
  initialStopId?: string | null;
  initialSelectedPlaceId?: string | null;
  initialFinderState?: JourneyLocalFinderInitialState;
};

function formattedPrice(place: JourneyLocalPlace) {
  if (!hasBookingLiveInformation(place) || place.availability !== "available" || !place.price) return null;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: place.price.currency, maximumFractionDigits: 0 }).format(place.price.total);
  } catch {
    return `${place.price.total} ${place.price.currency}`;
  }
}

function StayFinderSurface({
  finder,
  requestedPlaceId,
  workingTrip,
  context,
  navigationStops,
  notice,
  setNotice,
  setSelectedPlaceId,
  onSelectStop,
}: {
  finder: JourneyLocalFinderRenderState;
  requestedPlaceId: string | null;
  workingTrip: EasyTTrip;
  context: StayWorkspaceContext;
  navigationStops: JourneyPlannerStripStop[];
  notice: string | null;
  setNotice: (value: string | null) => void;
  setSelectedPlaceId: (value: string | null) => void;
  onSelectStop: (stopId: string) => void;
}) {
  const stopNavigationGuideRef = useWorkspaceOrientationTarget("stay", "stay-stop");
  const browseStaysGuideRef = useWorkspaceOrientationTarget("stay", "stay-options");
  const mutation = useTripShellMutation();
  const optionsRegionRef = useRef<HTMLElement | null>(null);
  const retryStaySearch = () => {
    // The retry button disappears while loading; keep keyboard position in Stay options.
    optionsRegionRef.current?.focus({ preventScroll: true });
    finder.retry();
  };
  const [stayQuery, setStayQuery] = useState("");
  const [stayView, setStayView] = useState<"list" | "map">("list");
  const [compact, setCompact] = useState(false);
  const onList = !compact || stayView === "list";
  const numbering = useMemo(() => new Map(finder.candidates.map((place, index) => [place.id, index + 1])), [finder.candidates]);
  const visibleCandidates = useMemo(() => finder.candidates.filter(place =>
    `${place.name} ${place.address}`.toLocaleLowerCase().includes(stayQuery.trim().toLocaleLowerCase())
  ), [finder.candidates, stayQuery]);
  const revealRow = useRef<string | null>(null);
  const listRegion = useRef<HTMLDivElement | null>(null);
  useEffect(() => { setStayQuery(""); setStayView("list"); revealRow.current = null; }, [context.key, workingTrip.id, workingTrip.ownerId]);
  const actionScopeRef = useRef({ identity: "", revision: 0 });
  const actionIdentity = JSON.stringify([workingTrip.ownerId, workingTrip.id, context.stop.id]);
  if (actionScopeRef.current.identity !== actionIdentity) actionScopeRef.current = { identity: actionIdentity, revision: actionScopeRef.current.revision + 1 };
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  const captureActionScope = () => {
    const scope = actionScopeRef.current;
    return () => mountedRef.current && actionScopeRef.current === scope;
  };
  const booking = stayBookingForStop(workingTrip, context.stop);
  const savedGoogleStays = savedGoogleStayReferencesForStop(workingTrip, context.stop.id);
  const partnerAction = getCurrentPartnerAction("accommodation");
  const mapDayNumber = workingTrip.planItems.find((day) => day.stopId === context.stop.id)?.dayNumber ?? null;
  const selected = finder.selectedPlace;
  const hasShortlist = shortlistedStays(workingTrip).some(item => item.stopId === context.stop.id);
  const detail = selected ? recommendationDetailForStayResult({ trip: workingTrip, place: selected, stayContext: context, surface: "stay" }) : null;
  const selectedSaved = selected ? stayIsSelected(workingTrip, context, selected) : false;
  const recordedBooking = Boolean(booking && !isPlannedMappedStay(workingTrip, context.stop));
  const handoffDetails = selected ? stayHandoffDetails(workingTrip, context.stop.id, selected) : null;
  const mapResults = useMemo(() => visibleCandidates.map((place) => ({
    ...mapResultForLocalPlace(place, "stay", { stopId: context.stop.id, dayNumber: mapDayNumber }),
    markerNumber: numbering.get(place.id),
  })), [context.stop.id, visibleCandidates, mapDayNumber, numbering]);
  const selectedMapResult = selected ? mapResults.find((result) => result.sourceId === selected.id) ?? null : null;
  const selectionOrigin = useRef<HTMLElement | null>(null);
  const selectionOriginLabel = useRef<string | null>(null);
  const selectionOriginMapId = useRef<string | null>(null);
  const focusedHandoff = useRef<string | null>(null);
  const [reviewHandoffIntent, setReviewHandoffIntent] = useState<{ scope: string; resultId: string; href: string } | null>(null);

  useEffect(() => {
    const viewport = window.matchMedia("(max-width: 900px)");
    const update = () => setCompact(viewport.matches);
    update();
    viewport.addEventListener("change", update);
    return () => viewport.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const reviewScope = JSON.stringify([workingTrip.id, workingTrip.ownerId, context.key]);
    if (reviewHandoffIntent && (reviewHandoffIntent.scope !== reviewScope || reviewHandoffIntent.href !== window.location.href)) {
      setReviewHandoffIntent(null);
      return;
    }
    if (!selected) return;
    // Wait until the canonical dialog has adapted before consuming deep-link focus.
    if (window.matchMedia("(max-width: 900px)").matches && !compact) return;
    const url = new URL(window.location.href);
    const resultId = mapResultSelectionId("stay", selected.id, context.stop.id);
    const scope = JSON.stringify([workingTrip.id, workingTrip.ownerId, context.stop.id, resultId]);
    const requestedReview = reviewHandoffIntent?.resultId === resultId;
    const requestedHash = url.hash === "#stay-handoff" && url.searchParams.get("stop") === context.stop.id && url.searchParams.get("result") === resultId && focusedHandoff.current !== scope;
    if (!requestedReview && !requestedHash) return;
    // Finder results may arrive after the review click or Next's hash scrolling.
    const frame = window.requestAnimationFrame(() => {
      if (window.location.href !== url.href) return;
      const handoff = document.getElementById("stay-handoff");
      if (!handoff) return;
      if (requestedReview) setReviewHandoffIntent(null);
      handoff.scrollIntoView({ block: "nearest" });
      handoff.focus({ preventScroll: true });
      if (requestedHash) {
        focusedHandoff.current = scope;
        url.hash = "";
        window.history.replaceState(window.history.state, "", url);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selected?.id, context.key, workingTrip.id, workingTrip.ownerId, compact, reviewHandoffIntent]);

  useEffect(() => {
    if (!onList || !selected || revealRow.current !== selected.id) return;
    const frame = window.requestAnimationFrame(() => {
      const row = Array.from(listRegion.current?.querySelectorAll<HTMLElement>("[data-stay-card]") ?? [])
        .find((card) => card.dataset.stayCard === selected.id);
      if (row) {
        row.scrollIntoView({ block: "nearest", inline: "nearest" });
        revealRow.current = null;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [onList, selected, visibleCandidates]);

  const selectPlace = (place: JourneyLocalPlace, source: "card" | "map" = "card") => {
    setReviewHandoffIntent(null);
    revealRow.current = source === "map" ? place.id : null;
    selectionOrigin.current = source === "card" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    selectionOriginLabel.current = selectionOrigin.current?.getAttribute("aria-label") ?? null;
    selectionOriginMapId.current = source === "map" ? mapResultSelectionId("stay", place.id, context.stop.id) : null;
    setSelectedPlaceId(place.id);
    finder.selectPlace(place);
  };

  const reviewPlace = (place: JourneyLocalPlace) => {
    setStayQuery("");
    setStayView("list");
    selectPlace(place);
    setReviewHandoffIntent({
      scope: JSON.stringify([workingTrip.id, workingTrip.ownerId, context.key]),
      resultId: mapResultSelectionId("stay", place.id, context.stop.id),
      href: window.location.href,
    });
  };

  const closeDetail = () => {
    setReviewHandoffIntent(null);
    revealRow.current = null;
    finder.clearSelection();
    setSelectedPlaceId(null);
    window.requestAnimationFrame(() => {
      const original = selectionOrigin.current;
      const returnLabel = selectionOriginLabel.current ?? (selected ? `Open details for ${selected.name}` : null);
      const replacement = selectionOriginMapId.current
        ? [...document.querySelectorAll<HTMLElement>("button[data-map-result-id]")].find((button) => button.dataset.mapResultId === selectionOriginMapId.current)
        : returnLabel
        ? [...document.querySelectorAll<HTMLElement>("button[aria-label]")].find((button) => button.getAttribute("aria-label") === returnLabel)
        : null;
      (original?.isConnected ? original : replacement)?.focus();
    });
  };

  const chooseStay = async (place: JourneyLocalPlace) => {
    const isCurrent = captureActionScope();
    const changed = await mutation.mutateTrip(
      (current) => planMappedStayForStop(current, context.stop.id, place),
      `stay-select-${context.stop.id}-${place.id}`,
      "stay-select",
    );
    if (!isCurrent()) return;
    if (changed) {
      setNotice(`${place.name} added to ${context.stop.name}. Not booked.`);
      trackEvent("stay_chosen", { trip_id: workingTrip.id, stop_id: context.stop.id, source: "stay_workspace" });
    }
  };

  const removeStay = async () => {
    if (!selected) return;
    const isCurrent = captureActionScope();
    const changed = await mutation.mutateTrip(
      (current) => clearPlannedMappedStayForStop(current, context.stop.id, selected),
      `stay-remove-${context.stop.id}-${selected.id}`,
    );
    if (!isCurrent()) return;
    if (!changed) return;
    setNotice(`${selected.name} removed. ${context.stop.name} needs a stay again.`);
  };

  const fullMapHref = (place: JourneyLocalPlace | null) => {
    const selectionId = place ? mapResultSelectionId("stay", place.id, context.stop.id) : undefined;
    return mapWorkspaceHref(
      workingTrip.id,
      context.stop.id,
      "stay",
      mapDayNumber,
      selectionId,
      place && selectionId ? mapResultHandoffForLocalPlace(place, "stay", context.stop.id, mapDayNumber, selectionId) : null,
      stayWorkspaceHref(workingTrip.id, context.stop.id, selectionId),
    );
  };

  const dateSummary = stayWorkspaceDateSummary(context);
  const showMap = finder.candidates.length > 0;
  const inventoryLoading = finder.accommodationInventoryStatus === "loading" && showMap;
  const inventoryUnavailable = finder.accommodationInventoryStatus === "unavailable" && showMap;
  const renderSelection = (atMap: boolean) => selected && detail ? <MorroviaContentDialog
    open inline autoFocusSelector="[data-stay-close]" ariaLabel={`Details for ${selected.name}`} onClose={closeDetail} className={styles.staySelection}
  >
    <div className={styles.selectionHeader}>
      {atMap ? <><span className={styles.resultNumber} aria-hidden="true">{numbering.get(selected.id)}</span><div><strong>{selected.name}</strong><p>{selected.address}</p></div></> : null}
      <EasyTButton data-stay-close icon={X} iconOnly size="small" variant="quiet" aria-label={`Close details for ${selected.name}`} onClick={closeDetail}>Close</EasyTButton>
    </div>
    {recordedBooking ? <p className={styles.selectionNote}>A booking is already saved for this stop. <EasyTLinkButton size="small" variant="quiet" href={`/journey/${encodeURIComponent(workingTrip.id)}/itinerary`}>Manage in itinerary</EasyTLinkButton></p>
      : selectedSaved ? <div className={styles.selectionActions}><span className={styles.selectedStatus}><Check aria-hidden="true" />Planned · Not booked</span><EasyTButton size="small" variant="quiet" disabled={mutation.saveState === "saving"} onClick={removeStay}>Remove from trip</EasyTButton></div>
      : <EasyTButton fullWidth loading={mutation.isPending(`stay-select-${context.stop.id}-${selected.id}`)} disabled={mutation.saveState === "saving"} onClick={() => chooseStay(selected)}>{booking ? "Replace planned stay" : "Add to trip"}</EasyTButton>}
    {partnerAction && handoffDetails ? <TripStayHandoff
      key={JSON.stringify([workingTrip.id, workingTrip.ownerId, context.key, selected.id, handoffDetails])}
      details={handoffDetails} action={partnerAction} compact
      context={{ placement: "stay_workspace_detail", tripId: workingTrip.id, stopId: context.stop.id, workspaceView: "stay", destinationCount: 1 }}
    /> : <div id="stay-handoff" tabIndex={-1} />}
    <details className={styles.propertyDetails} key={selected.id}>
      <summary>Property details</summary>
      <ItineraryItemDetail detail={detail} embedded omitMapAction pending={mutation.saveState === "saving"} onClose={closeDetail} />
    </details>
  </MorroviaContentDialog> : null;
  const mapPreview = showMap && (!compact || stayView === "map") ? <MorroviaMapPreview title="Stay map" href={fullMapHref(selected)} className={styles.stayMap} size="large">
    <JourneyPlannerMap stops={[]} legs={[]} selectedId="" plannerPins={[]} mapResults={mapResults} selectedMapResult={selectedMapResult} focusCoordinates={context.searchCoordinates} focusZoom={13} draftPinCoordinates={null} pinPlacementMode={false} surface={{ variant: "embedded", interaction: "pan-zoom" }} previewLabel={`Stay options in ${context.stop.name}`} onMapPinDrop={() => undefined} onPlannerPinSelect={() => undefined} onMapResultSelect={(result) => {
      const place = visibleCandidates.find((candidate) => candidate.id === result.sourceId);
      if (place) selectPlace(place, "map");
    }} onSelect={() => undefined} />
  </MorroviaMapPreview> : null;

  return <div className={`${styles.layout} ${styles.comparisonLayout} ${showMap ? "" : styles.layoutNoRail}`}>
    {notice || mutation.error ? <div className={styles.feedbackRow}>
      {notice ? <MorroviaBriefNotice title={notice} onDismiss={() => setNotice(null)} action={<EasyTButton size="small" variant="quiet" onClick={() => setNotice(null)}>Dismiss</EasyTButton>} /> : null}
      {mutation.error ? <MorroviaStatusBanner tone="warning" title="Stay update needs attention" detail={mutation.error} /> : null}
    </div> : null}

    <div ref={stopNavigationGuideRef} className={styles.stopNavigation}>
      <JourneyRouteStopTrack stops={navigationStops} ariaLabel="Choose an overnight trip stop" presentation="integrated" surface="standalone" onSelectStop={onSelectStop} />
    </div>

    {stayStopHeading(context, dateSummary, workingTrip.travellers)}

    <div className={styles.main}>


      {compact && showMap ? <EasyTSegmentedControl ariaLabel="Stay view" className={styles.viewSwitch}
        value={stayView} options={[{ label: "List", value: "list" }, { label: "Map", value: "map" }]}
        onChange={(view) => {
          if (view === "list" && selected) revealRow.current = selected.id;
          if (view === "map") setStayQuery("");
          setStayView(view);
        }}
      /> : null}

      {onList ? <TripStayShortlist trip={workingTrip} stopId={context.stop.id} places={finder.candidates} onReview={reviewPlace} /> : null}

      {booking && !finder.candidates.some((place) => stayIsSelected(workingTrip, context, place)) ? <MorroviaStatusBanner
        tone="success"
        title={`${recordedBooking ? "Saved stay" : "Planned stay"}: ${booking.title}`}
        detail={recordedBooking ? "Not in the current results." : "Not booked. This property is not in the current results."}
        actions={<EasyTLinkButton size="small" variant="secondary" href={`/journey/${encodeURIComponent(workingTrip.id)}/itinerary`}>Manage in itinerary</EasyTLinkButton>}
      /> : null}
      {onList && savedGoogleStays.length ? <section className={styles.googleReferences} aria-label="Saved Google stays">
        <strong>Saved from Google Maps</strong>
        <p>{savedGoogleStays.length} stay {savedGoogleStays.length === 1 ? "reference" : "references"} saved for this stop. No accommodation is booked by saving a place.</p>
        <EasyTLinkButton size="small" variant="secondary" href={mapWorkspaceHref(workingTrip.id, context.stop.id, "stay", mapDayNumber, null, null, stayWorkspaceHref(workingTrip.id, context.stop.id))}>View on map</EasyTLinkButton>
      </section> : null}

      <TripStay22Pilot
        key={JSON.stringify([actionIdentity, context.key, context.stop.longitude, context.stop.latitude, workingTrip.travellers])}
        stopName={context.stop.name}
        longitude={context.stop.longitude}
        latitude={context.stop.latitude}
        checkIn={context.checkIn}
        checkOut={context.checkOut}
        travellers={workingTrip.travellers}
      />

      <section className={styles.browseStays} aria-label="Compare stays" hidden={!onList}>
        <h3 ref={browseStaysGuideRef}>{hasShortlist ? "More stays" : "Stay options"}</h3>
        <section ref={optionsRegionRef} tabIndex={-1} className={styles.options} aria-label={`Stay options for ${context.stop.name}`}>
        <EntryReveal ready={finder.status === "ready" && visibleCandidates.length > 0} selector="[data-stay-result-name]" />
        {requestedPlaceId && finder.status !== "loading" && finder.accommodationInventoryStatus !== "loading" && !finder.candidates.some(place => place.id === requestedPlaceId) ? <MorroviaSectionStatus title="This stay is not in the current results" /> : null}
        {inventoryLoading ? <p className={styles.inventoryNote} role="status">Checking current room availability.</p> : null}
        {inventoryUnavailable ? <MorroviaSectionStatus compact state="error" title="Couldn’t check room availability" retryLabel="Retry stay search" onRetry={retryStaySearch} /> : null}
        {finder.status === "loading" ? <div className={styles.loading}><MorroviaSectionStatus title={`Finding stays in ${context.stop.name}…`} /><div aria-hidden="true"><MorroviaSkeleton height={72} radius="card" /><MorroviaSkeleton height={72} radius="card" /></div></div> : null}
        {finder.status === "failed" ? <MorroviaSectionStatus state="error" title="Couldn’t load stays" retryLabel="Try again" onRetry={retryStaySearch} /> : null}
        {finder.status === "empty" ? <MorroviaStatusBanner title="No stay options found" detail="Try again later." /> : null}
        {finder.candidates.length > 3 ? <EasyTField label="Search these stays" value={stayQuery} onChange={event => setStayQuery(event.target.value)} type="search" /> : null}
        {finder.candidates.length ? <div className={styles.comparisonList} ref={listRegion}>{visibleCandidates.map((place) => {
          const isSelected = place.id === selected?.id;
          const isChosen = stayIsSelected(workingTrip, context, place);
          const price = formattedPrice(place);
          const live = hasBookingLiveInformation(place) && place.availability === "available";
          const ratingSource = place.provider === "booking-demand" ? "Booking.com" : place.provider === "google-places" ? "Google" : null;
          return <article key={place.id} className={styles.resultRow} data-stay-card={place.id} aria-current={isSelected ? "true" : undefined}>
            <button type="button" className={styles.resultTrigger} aria-label={`Open details for ${place.name}`} aria-expanded={isSelected} onClick={() => isSelected ? closeDetail() : selectPlace(place)}>
              <span className={styles.resultNumber} aria-hidden="true">{numbering.get(place.id)}</span>
              <span className={styles.resultCopy}>
                <strong data-stay-result-name>{place.name}</strong>
                {place.address ? <small>{place.address}</small> : null}
                {place.rating !== undefined && ratingSource ? <small><Star aria-hidden="true" />{place.rating.toFixed(1)} · {ratingSource}{place.reviewCount ? ` · ${place.reviewCount.toLocaleString()} reviews` : ""}</small> : null}
                {live ? <small>{price ? `${price} total for your dates · Booking.com` : "Available for your dates · Booking.com"}</small> : null}
                {isChosen ? <small><Check aria-hidden="true" />{recordedBooking ? "Booking saved" : "Planned · Not booked"}</small> : null}
              </span>
            </button>
            {isSelected && onList ? renderSelection(false) : null}
          </article>;
        })}</div> : null}
        {stayQuery.trim() && !visibleCandidates.length ? <p>No stays match this search.</p> : null}
        </section>
      </section>
    </div>

    {mapPreview ? <aside className={styles.comparisonMap} data-selected-stay={compact && stayView === "map" && selected ? "" : undefined} aria-label="Stay map and selected property">
      {mapPreview}
      {compact && stayView === "map" ? renderSelection(true) : null}
    </aside> : null}
  </div>;
}

function stayWorkspaceDateSummary({ checkIn, checkOut }: StayWorkspaceContext) {
  return checkIn && checkOut
    ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).formatRange(new Date(`${checkIn}T12:00:00Z`), new Date(`${checkOut}T12:00:00Z`))
    : "Dates to confirm";
}

function stayStopHeading(context: StayWorkspaceContext, dateSummary: string, travellers?: number) {
  return <header className={styles.intro}>
    <h2 className={workspaceHeading.sectionTitle}>{travellers === undefined ? context.stop.name : `Stays in ${context.stop.name}`}</h2>
    <p><CalendarDays aria-hidden="true" />{dateSummary} · {context.nights} {context.nights === 1 ? "night" : "nights"}{travellers ? ` · ${travellers} ${travellers === 1 ? "traveller" : "travellers"}` : ""}</p>
  </header>;
}

function Stay22ProviderSurface({ testerAffiliateId, workingTrip, context, navigationStops, onSelectStop }: {
  testerAffiliateId: string;
  workingTrip: EasyTTrip;
  context: StayWorkspaceContext;
  navigationStops: JourneyPlannerStripStop[];
  onSelectStop: (stopId: string) => void;
}) {
  const stopNavigationGuideRef = useWorkspaceOrientationTarget("stay", "stay-stop");
  const mobile = useMobileTripWorkspace();
  return <div className={`${styles.layout} ${styles.layoutNoRail}`}>
    {mobile ? navigationStops.length > 1 ? <div ref={stopNavigationGuideRef} className={styles.mobileStayToolbar}>
      <EasyTSelect label="Overnight stop" labelClassName="sr-only" value={context.stop.id} onChange={event => onSelectStop(event.target.value)}>
        {navigationStops.map(stop => {
          const scope = stayWorkspaceContext(workingTrip, stop.id);
          if (!scope) return null;
          return <option key={stop.id} value={stop.id}>{scope.stop.name} · {scope.dateLabel}</option>;
        })}
      </EasyTSelect>
    </div> : null : <div ref={stopNavigationGuideRef} className={styles.stopNavigation}>
      <JourneyRouteStopTrack stops={navigationStops} ariaLabel="Choose an overnight trip stop" presentation="integrated" surface="standalone" onSelectStop={onSelectStop} />
    </div>}

    {stayStopHeading(context, stayWorkspaceDateSummary(context))}

    <Stay22SaveToTrip key={JSON.stringify([workingTrip.ownerId, workingTrip.id, context.stop.id, context.checkIn, context.checkOut])}
      trip={workingTrip} stop={context.stop} />

    <Stay22BookedStay key={JSON.stringify([workingTrip.ownerId, workingTrip.id, context.stop, context.checkIn, context.checkOut])}
      trip={workingTrip} stop={context.stop} />

    <Stay22TesterPreview
      key={JSON.stringify([workingTrip.ownerId, workingTrip.id, context.stop.id, context.checkIn, context.checkOut, context.stop.longitude, context.stop.latitude, workingTrip.travellers, workingTrip.currency, testerAffiliateId])}
      testerAffiliateId={testerAffiliateId}
      stopName={context.stop.name}
      longitude={context.stop.longitude}
      latitude={context.stop.latitude}
      checkIn={context.checkIn}
      checkOut={context.checkOut}
      travellers={workingTrip.travellers}
      currency={workingTrip.currency}
    />
  </div>;
}

export default function TripStayWorkspace({ trip, initialStopId, initialSelectedPlaceId, initialFinderState }: TripStayWorkspaceProps) {
  const router = useRouter();
  const testerAffiliateId = useStay22TesterAffiliateId();
  const mutation = useTripShellMutation();
  const workingTrip = mutation.trip.id === trip.id && mutation.trip.ownerId === trip.ownerId ? mutation.trip : trip;
  const overnightStops = useMemo(() => [...workingTrip.stops].filter((stop) => (stop.nights ?? 0) > 0).sort((left, right) => left.order - right.order), [workingTrip.stops]);
  const requestedStop = overnightStops.some((stop) => stop.id === initialStopId) ? initialStopId! : overnightStops[0]?.id ?? null;
  const [selectedStopId, setSelectedStopId] = useState<string | null>(requestedStop);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(initialSelectedPlaceId ?? null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (selectedStopId && overnightStops.some((stop) => stop.id === selectedStopId)) return;
    setSelectedStopId(overnightStops[0]?.id ?? null);
    setSelectedPlaceId(null);
  }, [overnightStops, selectedStopId]);

  const context = selectedStopId ? stayWorkspaceContext(workingTrip, selectedStopId) : null;
  const navigationStops = useMemo(() => selectedStopId ? routeTimelineStopsForTrip(workingTrip, { scopeId: selectedStopId }).filter((item) => item.kind === "stop" && overnightStops.some((stop) => stop.id === item.id)) : [], [overnightStops, selectedStopId, workingTrip]);

  const selectStop = (stopId: string) => {
    setSelectedStopId(stopId);
    setSelectedPlaceId(null);
    router.replace(stayWorkspaceHref(workingTrip.id, stopId), { scroll: false });
  };

  // This branch intentionally does not mount the legacy finder, even before the partner iframe loads.
  if (context && testerAffiliateId === undefined) {
    return <section className={styles.workspace} aria-label="Stay planning"><MorroviaSectionStatus compact title="Loading stays…" /></section>;
  }
  if (context && testerAffiliateId) {
    return <section className={styles.workspace} aria-label={`Stay planning for ${context.stop.name}`}>
      <Stay22ProviderSurface testerAffiliateId={testerAffiliateId} workingTrip={workingTrip} context={context} navigationStops={navigationStops} onSelectStop={selectStop} />
    </section>;
  }

  if (!context || !context.searchCoordinates) {
    return <section className={styles.workspace} aria-label="Stay planning"><TripStayShortlist trip={workingTrip} /><MorroviaStatusBanner title={overnightStops.length ? "This stop needs a mapped location" : "No overnight stays to plan"} detail={overnightStops.length ? "Add a trustworthy destination location before searching for accommodation." : "Add an overnight destination to the route before choosing accommodation."} actions={overnightStops.length ? <EasyTLinkButton size="small" variant="secondary" href={tripBuilderHref(workingTrip.id, workingTrip.ownerId)}>Adjust route</EasyTLinkButton> : undefined} /></section>;
  }

  return <section className={styles.workspace} aria-label={`Stay planning for ${context.stop.name}`}>
    <JourneyLocalFinder
      mapPresentation="maplibre"
      key={context.key}
      ownerId={workingTrip.ownerId}
      tripId={workingTrip.id}
      stopId={context.stop.id}
      canonicalPlaceId={context.stop.canonicalPlaceId}
      kind="stay"
      city={context.stop.name}
      country={context.stop.country}
      dayId={context.key}
      dayNumber={workingTrip.planItems.find((day) => day.stopId === context.stop.id)?.dayNumber}
      coordinates={context.searchCoordinates}
      selectedPlaceId={selectedPlaceId}
      savedPlaceIds={[]}
      initialState={initialFinderState}
      candidateLimit={6}
      autoSelectFirst={false}
      analyticsSurface="stay"
      render={(finder) => <StayFinderSurface finder={finder} requestedPlaceId={selectedPlaceId} workingTrip={workingTrip} context={context} navigationStops={navigationStops} notice={notice} setNotice={setNotice} setSelectedPlaceId={setSelectedPlaceId} onSelectStop={selectStop} />}
    />
  </section>;
}
