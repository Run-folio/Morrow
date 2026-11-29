"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AffiliateClickContext } from "@/lib/easyt/affiliate-click";
import { affiliateProviderLabel, type ResolvedAffiliateAction } from "@/lib/easyt/booking-readiness";
import { MorroviaAffiliateDisclosure, MorroviaAffiliateLink } from "./affiliate-link";
import { EasyTButton } from "./easyt-controls";
import styles from "./trip-stay-workspace.module.css";

/** View-only handoff: copying or opening a partner never changes trip state. */
export default function TripStayHandoff({ details, action, context, summary, compact = false }: {
  details: string;
  summary?: ReactNode;
  compact?: boolean;
  action: ResolvedAffiliateAction;
  context: AffiliateClickContext;
}) {
  const [state, setState] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const copy = async () => {
    setState("copying");
    try {
      await navigator.clipboard.writeText(details);
      if (mounted.current) setState("copied");
    } catch {
      if (mounted.current) setState("failed");
    }
  };
  const partnerLink = <MorroviaAffiliateLink size={compact ? "small" : "large"} action={{ ...action, cta: compact ? `Search on ${affiliateProviderLabel(action.provider)}` : `Open ${affiliateProviderLabel(action.provider)}` }} context={context} variant={compact ? "secondary" : "primary"} fullWidth={!compact} />;
  return <section id="stay-handoff" tabIndex={-1} className={compact ? styles.inlineHandoff : styles.partnerHandoff} aria-label="Find your stay">
    {compact ? null : <h2>Find your stay</h2>}
    {summary}
    {compact ? partnerLink : null}
    <EasyTButton size={compact ? "small" : "large"} fullWidth={!compact} variant={compact ? "quiet" : "secondary"} icon={state === "copied" ? Check : Copy} loading={state === "copying"} onClick={copy}>{state === "copied" ? "Stay details copied" : "Copy stay details"}</EasyTButton>
    <span className="sr-only" role="status">{state === "copied" ? "Stay details copied" : ""}</span>
    {state === "failed" ? <><p role="status">Couldn’t copy. Select these details:</p><pre className={styles.copyDetails}>{details}</pre></> : null}
    {!compact ? partnerLink : null}
    <MorroviaAffiliateDisclosure provider={action.provider} />
  </section>;
}
