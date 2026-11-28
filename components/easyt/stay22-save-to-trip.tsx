"use client";

import { useRef, useState } from "react";
import { BedDouble, Check, ExternalLink, Plus } from "lucide-react";
import { accommodationDatesReady, manualStayVisitKey } from "@/lib/easyt/accommodation";
import { curatedStaysForStop, saveCuratedStayForVisit } from "@/lib/easyt/curated-stays";
import type { EasyTTrip, TripStop } from "@/lib/easyt/trip";
import { shortlistedStays } from "@/lib/easyt/trip-starter";
import { EasyTButton, EasyTLinkButton } from "./easyt-controls";
import { MorroviaStatusBanner } from "./morrovia-feedback";
import { useTripShellMutation } from "./trip-shell-client";
import TripStayShortlist from "./trip-stay-shortlist";
import styles from "./stay22-tester-preview.module.css";
import shortlistStyles from "./trip-stay-shortlist.module.css";

export default function Stay22SaveToTrip({trip, stop}: {trip: EasyTTrip; stop: TripStop}) {
  const mutation = useTripShellMutation();
  const inFlight = useRef(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const saved = shortlistedStays(trip).filter(item => item.stopId === stop.id);
  const visit = manualStayVisitKey(trip, stop.id);
  const options = visit && accommodationDatesReady(stop, trip) ? curatedStaysForStop(stop) : [];
  if (!options.length && !saved.length) return null;

  return <div className={styles.savedStays}>
    <TripStayShortlist trip={trip} stopId={stop.id} />
    {options.length ? <section className={styles.panel} aria-label={`Hotel picks for ${stop.name}`}>
      <div className={styles.heading}>
        <h3>Hotel picks in {stop.name}</h3>
        <p>Save a place to consider. Check prices and availability with the hotel.</p>
      </div>
      {options.map(hotel => {
        const selected = saved.some(item => item.placeId === hotel.id);
        return <article key={hotel.id} className={shortlistStyles.copy}>
          <h4 className={styles.hotelName}><BedDouble size={18} aria-hidden="true" />{hotel.name}</h4>
          <p>{hotel.area}</p>
          <div className={styles.actions}>
            {!selected || pending === hotel.id ? <EasyTButton size="small" icon={Plus}
              loading={pending === hotel.id} disabled={Boolean(pending) || !mutation.mutationReady || mutation.hasPendingSaves()}
              aria-label={`Save ${hotel.name} to trip`}
              onClick={async () => {
                if (!visit || inFlight.current || !mutation.mutationReady || mutation.hasPendingSaves()) return;
                inFlight.current = true;
                setPending(hotel.id);
                setError(false);
                try {
                  const changed = await mutation.mutateTrip(current => saveCuratedStayForVisit(current, stop.id, visit, hotel.id),
                    `curated-stay-${stop.id}-${hotel.id}`);
                  if (!changed) setError(true);
                } catch { setError(true); }
                finally { inFlight.current = false; setPending(null); }
              }}>Save to trip</EasyTButton>
            : <span className={styles.savedLabel} role="status"><Check size={16} aria-hidden="true" />{
              mutation.saveState === "error" ? "Save not confirmed"
              : mutation.saveState === "saving" ? "Saving…"
              : mutation.saveState === "device" ? "Saved on this device"
              : "Saved to trip"
            }</span>}
            <EasyTLinkButton size="small" variant="secondary" icon={ExternalLink} href={hotel.url} target="_blank"
              rel="noopener noreferrer" aria-label={`Check availability for ${hotel.name} (new tab)`}>Check availability</EasyTLinkButton>
          </div>
        </article>;
      })}
      {error || mutation.error ? <MorroviaStatusBanner tone="warning" title="Stay save not confirmed" detail={mutation.error || "Check that this stop is still current, then try again."} /> : null}
    </section> : null}
  </div>;
}
