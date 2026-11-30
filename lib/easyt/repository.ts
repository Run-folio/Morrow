import "server-only";

import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";

import { getEasyTDatabase } from "./database";
import { createFeedbackSurveyStore, type FeedbackSurveySql } from "./feedback-survey-store.ts";
import {
  canPromoteTripForOwner,
  canonicalTripForOwner,
  decideExistingTripPromotion,
  duplicateTripDocument,
  type TripPromotionConflictReason,
} from "./trip-promotion";
import {
  EasyTTripSaveConflictError,
  nextTripUpdatedAt,
} from "./trip-continuity";
import type { EasyTTrip, PersonalPlan } from "./trip";
import { personalPlanDecision, personalPlanEditDecision, withoutPersonalPlans, type PersonalPlanCreate, type PersonalPlanDecision,
  type PersonalPlanEdit, type PersonalPlanEditDecision } from "./personal-plans.ts";
import { creationIntentDigest, editIntentDigest } from "./personal-plan-receipts.server.ts";
import { prepareMobileViatorPlacement, replayMobileViatorPlacement, validMobileViatorOperation, withoutMobileViatorOperationMarkers,
  type MobileViatorPlacement, type MobileViatorPlacementResult, type MobileViatorReceipt } from "./mobile/activity-placement.ts";
import { requireReadableTripDocument, prepareTripDocumentForWrite } from "./trip-document.ts";
import { mobileTransportMarkIntentDigest, prepareMobileTransportMark, readMobileTransportMarkInput, replayMobileTransportMark,
  withoutMobileTransportMarkReceipts, type MobileTransportMarkInput, type MobileTransportMarkReceipt, type MobileTransportMarkResult } from "./mobile/transport-mark.ts";
import { prepareMobileStay, replayMobileStay, validMobileStayOperation, withoutMobileStayMarkers,
  type MobileStayPlan, type MobileStayPlanResult, type MobileStayReceipt } from "./mobile/stay-placement.ts";
import { normalizeLegacyGeneratedDayContext } from "./itinerary-generated-context.ts";
import { normalizedLegEndpoints } from "./trip-persistence";
import { resolveTripTransferJourneys } from "./multimodal-transfer-resolution.server";
import { reconcileLegacyTransportTrip } from "./transport-leg-compatibility";
import { defaultTravelProfile, travelProfileFromUnknown, type TravelProfile } from "./travel-profile";
import { defaultTravelReadinessProfile, isTravelReadinessProfile, type TravelReadinessProfile } from "./travel-readiness";
import { getEasyTAuthSecret } from "./auth-environment.ts";

type TripDocumentRow = { document: unknown };
export type EasyTUserPreferences = {
  language: "en" | "es";
  travelProfile: TravelProfile;
  travelReadinessProfile: TravelReadinessProfile;
  workspaceGuideVersionSeen: number;
};
export type EasyTUserPreferencesUpdate = Partial<EasyTUserPreferences>;

export type EasyTEmailEvent = {
  id: string;
  providerId: string | null;
  recipientEmail: string;
  subject: string;
  template: string;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

type GiftRow = {
  id: string;
  trip_id: string;
  sender_id: string;
  recipient_email: string;
  note: string | null;
  token_hash: string;
  status: "pending" | "claimed" | "revoked" | "expired";
  claimed_by: string | null;
  claimed_trip_id: string | null;
  expires_at: string;
  sender_name: string | null;
  sender_email: string;
  trip_title: string;
  document: unknown;
};

export type EasyTGiftPreview = {
  tripTitle: string;
  senderName: string;
  recipientEmail: string;
  note: string | null;
  status: GiftRow["status"];
  expiresAt: string;
};

export async function reserveEasyTEmailEvent(input: {
  recipientEmail: string;
  subject: string;
  template: string;
  idempotencyKey: string;
}) {
  const sql = getEasyTDatabase();
  const id = randomUUID();
  const inserted = (await sql`
    insert into easyt_email_events (
      id, recipient_email, subject, template, status, idempotency_key
    ) values (
      ${id}, ${input.recipientEmail}, ${input.subject}, ${input.template}, 'queued', ${input.idempotencyKey}
    )
    on conflict (idempotency_key) where idempotency_key is not null do nothing
    returning id
  `) as Array<{ id: string }>;
  if (inserted[0]) return { eventId: inserted[0].id, duplicate: false };

  const existing = (await sql`
    select id, provider_id as "providerId", status
    from easyt_email_events
    where idempotency_key = ${input.idempotencyKey}
    limit 1
  `) as Array<{ id: string; providerId: string | null; status: string }>;
  const event = existing[0];
  if (!event) return { duplicate: false };

  if (event.status === "failed") {
    const retry = (await sql`
      update easyt_email_events
      set status = 'queued', error_message = null, updated_at = now()
      where id = ${event.id} and status = 'failed'
      returning id
    `) as Array<{ id: string }>;
    if (retry[0]) return { eventId: event.id, duplicate: false, providerId: event.providerId };
  }

  return { eventId: event.id, providerId: event.providerId, duplicate: true };
}

export async function finishEasyTEmailEvent(input: {
  eventId: string;
  providerId?: string | null;
  status: "sent" | "failed";
  errorMessage?: string | null;
}) {
  const sql = getEasyTDatabase();
  await sql`
    update easyt_email_events
    set provider_id = coalesce(${input.providerId ?? null}, provider_id),
      status = ${input.status}, error_message = ${input.errorMessage ?? null}, updated_at = now()
    where id = ${input.eventId}
  `;
}

export async function updateEasyTEmailEvent(input: { providerId: string; status: string; occurredAt?: string }) {
  const sql = getEasyTDatabase();
  await sql`
    update easyt_email_events
    set status = ${input.status}, updated_at = ${input.occurredAt ?? new Date().toISOString()}
    where provider_id = ${input.providerId}
  `;
}

export async function listEasyTEmailEvents(limit = 250): Promise<EasyTEmailEvent[]> {
  const sql = getEasyTDatabase();
  const rows = (await sql`
    select id, provider_id as "providerId", recipient_email as "recipientEmail", subject, template,
      status, error_message as "errorMessage", created_at as "createdAt", updated_at as "updatedAt"
    from easyt_email_events order by created_at desc limit ${Math.min(Math.max(limit, 1), 500)}
  `) as EasyTEmailEvent[];
  return rows;
}

const tokenHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export async function ensureEasyTUser(
  ownerId: string,
  email: string,
  name?: string | null,
) {
  const sql = getEasyTDatabase();
  await sql`
    insert into easyt_users (id, email, name)
    values (${ownerId}, ${email}, ${name ?? null})
    on conflict (id) do update set
      email = excluded.email,
      name = coalesce(excluded.name, easyt_users.name),
      updated_at = now()
  `;
}

export async function getEasyTUserPreferences(
  ownerId: string,
): Promise<EasyTUserPreferences> {
  const sql = getEasyTDatabase();
  const rows = (await sql`
    select preferences from easyt_users where id = ${ownerId} limit 1
  `) as Array<{ preferences: Record<string, unknown> }>;
  const travelProfile = travelProfileFromUnknown(rows[0]?.preferences?.travelProfile);
  return {
    language: rows[0]?.preferences?.language === "es" ? "es" : "en",
    travelProfile: travelProfile ?? defaultTravelProfile,
    travelReadinessProfile: isTravelReadinessProfile(rows[0]?.preferences?.travelReadinessProfile) ? rows[0].preferences.travelReadinessProfile : defaultTravelReadinessProfile,
    workspaceGuideVersionSeen: Number.isSafeInteger(rows[0]?.preferences?.workspaceGuideVersionSeen)
      && Number(rows[0]?.preferences?.workspaceGuideVersionSeen) >= 0
      ? Number(rows[0]?.preferences?.workspaceGuideVersionSeen)
      : 0,
  };
}

export async function updateEasyTUserPreferences(
  ownerId: string,
  preferences: EasyTUserPreferencesUpdate,
) {
  const sql = getEasyTDatabase();
  await sql`
    update easyt_users
    set preferences = preferences || ${JSON.stringify(preferences)}::jsonb,
      updated_at = now()
    where id = ${ownerId}
  `;
}

export async function getCountryStamps(ownerId: string) {
  const sql = getEasyTDatabase();
  return (await sql`
    select country_id as "countryId", status
    from easyt_country_stamps
    where owner_id = ${ownerId}
  `) as Array<{ countryId: string; status: "visited" | "want" }>;
}

export async function setCountryStamp(
  ownerId: string,
  countryId: string,
  status: "visited" | "want" | null,
) {
  const sql = getEasyTDatabase();
  if (status === null) {
    await sql`delete from easyt_country_stamps where owner_id = ${ownerId} and country_id = ${countryId}`;
    return;
  }
  await sql`
    insert into easyt_country_stamps (owner_id, country_id, status)
    values (${ownerId}, ${countryId}, ${status})
    on conflict (owner_id, country_id) do update set
      status = excluded.status,
      updated_at = now()
  `;
}

export async function getCountryMemories(ownerId: string) {
  const sql = getEasyTDatabase();
  return (await sql`
    select country_id as "countryId", note, photo_data as "photoData"
    from easyt_country_memories where owner_id = ${ownerId}
  `) as Array<{ countryId: string; note: string | null; photoData: string | null }>;
}

export async function setCountryMemory(input: { ownerId: string; countryId: string; note?: string; photoData?: string | null }) {
  const sql = getEasyTDatabase();
  await sql`
    insert into easyt_country_memories (owner_id, country_id, note, photo_data)
    values (${input.ownerId}, ${input.countryId}, ${input.note?.trim() || null}, ${input.photoData || null})
    on conflict (owner_id, country_id) do update set note = excluded.note, photo_data = excluded.photo_data, updated_at = now()
  `;
}

function contextualFeedbackStore() {
  return createFeedbackSurveyStore(getEasyTDatabase() as unknown as FeedbackSurveySql);
}

export async function getContextualFeedbackState(ownerId: string) {
  return contextualFeedbackStore().state(ownerId);
}

export async function dismissContextualFeedback(ownerId: string) {
  return contextualFeedbackStore().dismiss(ownerId);
}

export async function submitContextualFeedback(input: { ownerId: string; attemptId: string; rating: number; comment?: string }) {
  return contextualFeedbackStore().submit(input);
}

export async function createEasyTFeedback(input: {
  ownerId: string;
  rating: number;
  comment?: string;
  surface?: string;
}) {
  const sql = getEasyTDatabase();
  await sql`
    insert into easyt_feedback (owner_id, rating, comment, surface)
    values (${input.ownerId}, ${input.rating}, ${input.comment?.trim() || null}, ${input.surface ?? "dashboard"})
  `;
}

export type EasyTFeedbackRow = {
  id: string;
  ownerId: string | null;
  ownerEmail: string | null;
  rating: number;
  comment: string | null;
  surface: string;
  status: EasyTFeedbackStatus;
  internalNote: string | null;
  triagedBy: string | null;
  triagedAt: string | null;
  createdAt: string;
};

export const easyTFeedbackStatuses = ["new", "reviewed", "planned", "resolved"] as const;
export type EasyTFeedbackStatus = (typeof easyTFeedbackStatuses)[number];

export async function listEasyTFeedback(): Promise<EasyTFeedbackRow[]> {
  const sql = getEasyTDatabase();
  return (await sql`
    select feedback.id,
      feedback.owner_id as "ownerId",
      users.email as "ownerEmail",
      feedback.rating,
      feedback.comment,
      feedback.surface,
      feedback.status,
      feedback.internal_note as "internalNote",
      feedback.triaged_by as "triagedBy",
      feedback.triaged_at as "triagedAt",
      feedback.created_at as "createdAt"
    from easyt_feedback feedback
    left join easyt_users users on users.id = feedback.owner_id
    order by feedback.created_at desc
    limit 500
  `) as EasyTFeedbackRow[];
}

export async function updateEasyTFeedbackTriage(input: {
  feedbackId: string;
  status: EasyTFeedbackStatus;
  internalNote: string;
  triagedBy: string;
}) {
  const sql = getEasyTDatabase();
  const rows = (await sql`
    update easyt_feedback
    set status = ${input.status},
      internal_note = ${input.internalNote.trim() || null},
      triaged_by = ${input.triagedBy},
      triaged_at = now()
    where id = ${input.feedbackId}::uuid
    returning id
  `) as Array<{ id: string }>;
  return Boolean(rows[0]);
}

export async function listTripsForOwner(ownerId: string): Promise<EasyTTrip[]> {
  const sql = getEasyTDatabase();
  const rows = (await sql`
    select document
    from easyt_trips
    where owner_id = ${ownerId} and deleted_at is null
    order by updated_at desc
  `) as TripDocumentRow[];
  return rows.map((row) => requireReadableTripDocument(row.document)).map((trip) => normalizeLegacyGeneratedDayContext(reconcileLegacyTransportTrip(trip)));
}

export async function getTripForOwner(
  ownerId: string,
  tripId: string,
): Promise<EasyTTrip | null> {
  const sql = getEasyTDatabase();
  const rows = (await sql`
    select document
    from easyt_trips
    where id = ${tripId} and owner_id = ${ownerId} and deleted_at is null
    limit 1
  `) as TripDocumentRow[];
  // Provider refresh belongs to a revision-checked save, not a read of an
  // already acknowledged document. Keep only deterministic legacy projections.
  return rows[0] ? normalizeLegacyGeneratedDayContext(reconcileLegacyTransportTrip(requireReadableTripDocument(rows[0].document))) : null;
}

export async function saveTripForOwner(
  ownerId: string,
  trip: EasyTTrip,
  options: { sourceSchemaVersion: 1 | 2 } = { sourceSchemaVersion: trip.schemaVersion },
): Promise<EasyTTrip> {
  if (trip.ownerId !== ownerId) throw new Error("Trip ownership mismatch.");
  const sql = getEasyTDatabase();
  // Stop IDs originate in the builder (for example `tokyo`) and are only
  // unique inside one trip. The database stores stops in a shared table, so
  // namespace them before persistence and update every relation atomically.
  // The incoming updatedAt remains the compare-and-swap token; only the
  // repository issues the next token after the update has won.
  const normalizedTrip = normalizeLegacyGeneratedDayContext(prepareTripDocumentForWrite(withoutPersonalPlans(trip)));
  const routedTrip = await resolveTripTransferJourneys(normalizedTrip);
  const document = canonicalTripForOwner(ownerId, routedTrip, nextTripUpdatedAt(trip.updatedAt));
  const documentJson = JSON.stringify(document);
  const transactionResults = await sql.transaction((tx) => [
    tx`select pg_advisory_xact_lock(hashtextextended(${document.id}, 0))`,
    // Older documents may omit receipt metadata. Restore it only for the same
    // exact persisted transport binding; don't resurrect deleted or rebound
    // bookings or trust native fields first supplied by an ordinary web PUT.
    tx`
      with proposed as (select ${documentJson}::jsonb as value),
      stored as (
        select document #> '{brief,personalPlans}' as plans, document #> '{brief,bookings}' as bookings
        from easyt_trips where id = ${document.id} and owner_id = ${ownerId} and deleted_at is null
      ), protected as (
        select (case when stored.plans is null then proposed.value
          else jsonb_set(proposed.value, '{brief,personalPlans}', stored.plans, true) end) as value, stored.bookings
        from proposed left join stored on true
      )
      select set_config('morrovia.save_document',
        (case when jsonb_typeof(protected.value #> '{brief,bookings}') = 'array' then
          jsonb_set(protected.value, '{brief,bookings}', coalesce((
            select jsonb_agg(
              case when jsonb_typeof(incoming.entry) <> 'object' then incoming.entry
                else (incoming.entry - 'mobileTransportMarkOperationId' - 'mobileTransportDepartureDate')
                  || jsonb_strip_nulls(jsonb_build_object(
                    'mobileTransportMarkOperationId', existing.entry -> 'mobileTransportMarkOperationId',
                    'mobileTransportDepartureDate', existing.entry -> 'mobileTransportDepartureDate'
                  )) end order by incoming.position
            )
            from jsonb_array_elements(protected.value #> '{brief,bookings}') with ordinality incoming(entry,position)
            left join lateral (
              select original.entry from jsonb_array_elements(
                case when jsonb_typeof(protected.bookings) = 'array' then protected.bookings else '[]'::jsonb end
              ) original(entry)
              where incoming.entry ->> 'type' = 'transport' and original.entry ->> 'type' = 'transport'
                and incoming.entry ->> 'id' = original.entry ->> 'id'
                and jsonb_typeof(incoming.entry -> 'transportLegBinding') = 'object'
                and incoming.entry -> 'transportLegBinding' = original.entry -> 'transportLegBinding'
              limit 1
            ) existing on true
          ), '[]'::jsonb), true) else protected.value end)::text, true),
        set_config('morrovia.save_won', 'false', true)
      from protected
    `,
    tx`
      with saved as (update easyt_trips
      set title = ${document.title},
        start_date = ${document.startDate},
        end_date = ${document.endDate},
        travellers = ${document.travellers},
        status = case when document ->> 'status' = 'planned' and ${document.status} = 'draft' then 'planned' else ${document.status} end,
        pace = ${document.brief.pace},
        currency = ${document.currency},
        brief = current_setting('morrovia.save_document')::jsonb -> 'brief',
        document = jsonb_set(
          current_setting('morrovia.save_document')::jsonb,
          '{status}',
          to_jsonb(case when document ->> 'status' = 'planned' and ${document.status} = 'draft' then 'planned' else ${document.status} end),
          true
        ),
        schema_version = ${document.schemaVersion},
        updated_at = ${document.updatedAt}
      where id = ${document.id}
        and owner_id = ${ownerId}
        and deleted_at is null
        and document ->> 'updatedAt' = ${trip.updatedAt}
        and (schema_version < 2 or ${options.sourceSchemaVersion} >= 2)
        and schema_version <= 2
      returning document)
      select document, set_config('morrovia.save_won', 'true', true),
        set_config('morrovia.save_document', document::text, true) from saved
    `,
    tx`
      delete from easyt_recommendations
      where trip_id = ${document.id}
        and exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.save_won', true) = 'true'
            and document = current_setting('morrovia.save_document')::jsonb
        )
    `,
    tx`
      delete from easyt_plan_items
      where trip_id = ${document.id}
        and exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.save_won', true) = 'true'
            and document = current_setting('morrovia.save_document')::jsonb
        )
    `,
    tx`
      delete from easyt_legs
      where trip_id = ${document.id}
        and exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.save_won', true) = 'true'
            and document = current_setting('morrovia.save_document')::jsonb
        )
    `,
    tx`
      delete from easyt_stops
      where trip_id = ${document.id}
        and exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.save_won', true) = 'true'
            and document = current_setting('morrovia.save_document')::jsonb
        )
    `,
    ...document.stops.map(
      (stop) => tx`
        insert into easyt_stops (
          id, trip_id, stop_order, name, country, latitude, longitude,
          arrival_date, departure_date, nights
        )
        select
          ${stop.id}, ${document.id}, ${stop.order}, ${stop.name}, ${stop.country},
          ${stop.latitude}, ${stop.longitude}, ${stop.arrivalDate}, ${stop.departureDate}, ${stop.nights}
        where exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.save_won', true) = 'true'
            and document = current_setting('morrovia.save_document')::jsonb
        )
      `,
    ),
    ...document.legs.map(
      (leg) => {
        const endpoint = normalizedLegEndpoints(document.id, leg);
        return tx`
        insert into easyt_legs (
          id, trip_id, from_stop_id, to_stop_id,
          from_endpoint_id, to_endpoint_id, from_endpoint_kind, to_endpoint_kind,
          mode, distance_km,
          duration_minutes, provider, route_metadata
        )
        select
          ${leg.id}, ${document.id}, ${endpoint.fromStopId}, ${endpoint.toStopId},
          ${endpoint.fromEndpointId}, ${endpoint.toEndpointId}, ${endpoint.fromEndpointKind}, ${endpoint.toEndpointKind},
          ${leg.mode},
          ${leg.distanceKm}, ${leg.durationMinutes}, ${leg.provider}, ${JSON.stringify(leg.routeMetadata)}
        where exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.save_won', true) = 'true'
            and document = current_setting('morrovia.save_document')::jsonb
        )
        `;
      },
    ),
    ...document.planItems.map(
      (item) => tx`
        insert into easyt_plan_items (
          id, trip_id, stop_id, day_number, plan_date, item_type, title,
          reason, notes, starts_at, ends_at, booking_url, latitude, longitude
        )
        select
          ${item.id}, ${document.id}, ${item.stopId}, ${item.dayNumber}, ${item.date},
          ${item.type}, ${item.title}, ${item.reason}, ${JSON.stringify(item.notes)},
          ${item.startsAt}, ${item.endsAt}, ${item.bookingUrl}, ${item.latitude}, ${item.longitude}
        where exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.save_won', true) = 'true'
            and document = current_setting('morrovia.save_document')::jsonb
        )
      `,
    ),
    ...document.recommendations.map(
      (recommendation) => tx`
        insert into easyt_recommendations (
          id, trip_id, rule, severity, message, proposed_change, status
        )
        select
          ${recommendation.id}, ${document.id}, ${recommendation.rule}, ${recommendation.severity},
          ${recommendation.message}, ${JSON.stringify(recommendation.proposedChange)}, ${recommendation.status}
        where exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.save_won', true) = 'true'
            and document = current_setting('morrovia.save_document')::jsonb
        )
      `,
    ),
  ]);

  const updated = (transactionResults[2] as TripDocumentRow[])[0]?.document;
  if (updated !== undefined) return requireReadableTripDocument(updated);

  const rows = (await sql`
    select owner_id as "ownerId", deleted_at as "deletedAt", document
    from easyt_trips
    where id = ${trip.id}
    limit 1
  `) as Array<{ ownerId: string; deletedAt: string | null; document: unknown }>;
  const existing = rows[0];
  if (!existing) throw new Error("Trip not found.");
  if (existing.ownerId !== ownerId) throw new Error("Trip ownership mismatch.");
  const existingTrip = requireReadableTripDocument(existing.document);
  throw new EasyTTripSaveConflictError(
    existing.deletedAt
      ? "This trip was removed from the cloud. This device did not recreate it."
      : "This trip changed on another device. This device did not replace it.",
    existingTrip,
    existing.deletedAt ? "cloud-deleted" : "cloud-changed",
  );
}

type PersonalPlanConflict = Exclude<PersonalPlanDecision, "create" | "already-saved"> | "schema-changed" | "superseded";
export type PersonalPlanWriteResult =
  | { outcome: "created" | "already-saved"; trip: EasyTTrip; plan: PersonalPlan }
  | { outcome: "not-found" }
  | { outcome: "conflict"; reason: PersonalPlanConflict };

/** Narrow JSON append: no route resolution/provider calls or rebuilding normalized child rows. */
export async function createPersonalPlanForOwner(
  ownerId: string,
  tripId: string,
  input: PersonalPlanCreate,
): Promise<PersonalPlanWriteResult> {
  const sql = getEasyTDatabase();
  const read = async () => {
    const rows = (await sql`
      select document, schema_version as version
      from easyt_trips
      where id = ${tripId} and owner_id = ${ownerId} and deleted_at is null
      limit 1
    `) as Array<TripDocumentRow & { version: number }>;
    const row = rows[0];
    if (!row) return null;
    const trip = requireReadableTripDocument(row.document);
    return trip.id === tripId && trip.ownerId === ownerId ? { trip, version: row.version } : null;
  };
  const resolveReplay = async (trip: EasyTTrip, decision: PersonalPlanDecision): Promise<PersonalPlanWriteResult> => {
    if (decision === "already-saved" || decision === "id-conflict") {
      // Only a first successful edit creates a capture of the immutable initial
      // payload. A fresh create with no extant plan never needs this table.
      const rows = (await sql`
        select intent_digest as digest
        from morrovia_personal_plan_receipts
        where owner_id = ${ownerId} and trip_id = ${tripId}
          and command_kind = 'creation' and operation_id = ${input.plan.id}::uuid
      `) as Array<{ digest: string }>;
      const originalDigest = rows[0]?.digest;
      if (originalDigest && originalDigest !== creationIntentDigest(input.plan)) {
        return { outcome: "conflict", reason: "id-conflict" };
      }
      if (decision === "already-saved") return { outcome: decision, trip, plan: input.plan };
      if (originalDigest) return { outcome: "conflict", reason: "superseded" };
    }
    return { outcome: "conflict", reason: decision === "create" ? "revision-changed" : decision };
  };
  const original = await read();
  if (!original) return { outcome: "not-found" };
  if (original.version !== 2) return { outcome: "conflict", reason: "schema-changed" };
  const decision = personalPlanDecision(original.trip, input);
  if (decision !== "create") return resolveReplay(original.trip, decision);

  const revision = nextTripUpdatedAt(original.trip.updatedAt);
  const append = JSON.stringify([input.plan]);
  const result = await sql.transaction((tx) => [
    tx`select pg_advisory_xact_lock(hashtextextended(${tripId}, 0))`,
    tx`
      update easyt_trips
      set brief = jsonb_set(document -> 'brief', '{personalPlans}',
            coalesce(document #> '{brief,personalPlans}', '[]'::jsonb) || ${append}::jsonb, true),
          document = jsonb_set(jsonb_set(document, '{brief,personalPlans}',
            coalesce(document #> '{brief,personalPlans}', '[]'::jsonb) || ${append}::jsonb, true),
            '{updatedAt}', to_jsonb(${revision}::text), true),
          updated_at = ${revision}
      where id = ${tripId}
        and owner_id = ${ownerId}
        and document ->> 'ownerId' = ${ownerId}
        and deleted_at is null
        and schema_version = 2
        and document ->> 'schemaVersion' = '2'
        and document ->> 'updatedAt' = ${input.expectedRevision}
      returning document
    `,
  ]);
  const updated = (result[1] as TripDocumentRow[])[0];
  if (updated) {
    return { outcome: "created", trip: requireReadableTripDocument(updated.document), plan: input.plan };
  }

  // Another request may have won while this one waited on the shared trip lock.
  // Only the exact still-bound prior intent can acknowledge this request.
  const canonical = await read();
  if (!canonical) return { outcome: "not-found" };
  if (canonical.version !== 2) return { outcome: "conflict", reason: "schema-changed" };
  return resolveReplay(canonical.trip, personalPlanDecision(canonical.trip, input));
}

type PersonalPlanEditConflict = Exclude<PersonalPlanEditDecision, "update" | "already-saved" | "not-found"> | "schema-changed";
type PersonalPlanEditResult =
  | { outcome: "updated" | "already-saved"; operationId: string; trip: EasyTTrip; plan: PersonalPlan }
  | { outcome: "not-found" }
  | { outcome: "conflict"; reason: PersonalPlanEditConflict };

/** Only edit four authored fields. The trip revision fences both the plan and its calendar occurrence. */
export async function editPersonalPlanForOwner(ownerId: string, tripId: string, input: PersonalPlanEdit): Promise<PersonalPlanEditResult> {
  const sql = getEasyTDatabase();
  const intent = editIntentDigest(input);
  const read = async () => {
    // Read the private receipt and canonical document from the same database snapshot.
    const rows = (await sql`
      select trips.document, trips.schema_version as version, r.operation_id::text as "operationId", r.intent_digest as digest,
        exists (select 1 from morrovia_personal_plan_receipts newer
          where newer.owner_id = trips.owner_id and newer.trip_id = trips.id and newer.command_kind = 'edit'
            and newer.plan_id = r.plan_id and newer.applied_revision > r.applied_revision) as superseded
      from easyt_trips trips
      left join morrovia_personal_plan_receipts r on r.owner_id = trips.owner_id and r.trip_id = trips.id
        and r.command_kind = 'edit' and r.operation_id = ${input.operationId}::uuid
      where trips.id = ${tripId} and trips.owner_id = ${ownerId} and trips.deleted_at is null
      limit 1
    `) as Array<TripDocumentRow & { version: number; operationId: string | null; digest: string | null; superseded: boolean }>;
    const row = rows[0];
    if (!row) return null;
    const trip = requireReadableTripDocument(row.document);
    return trip.id === tripId && trip.ownerId === ownerId ? { ...row, trip } : null;
  };
  const decide = (row: NonNullable<Awaited<ReturnType<typeof read>>>) =>
    personalPlanEditDecision(row.trip, input, row.operationId
      ? { matches: row.digest === intent && row.operationId === input.operationId, superseded: row.superseded } : undefined);
  const finish = (row: Awaited<ReturnType<typeof read>>, decision?: PersonalPlanEditDecision): PersonalPlanEditResult => {
    if (!row) return { outcome: "not-found" };
    if (row.version !== 2) return { outcome: "conflict", reason: "schema-changed" };
    const result = decision ?? decide(row);
    if (result === "not-found") return { outcome: result };
    if (result === "already-saved" && row.operationId) {
      return { outcome: result, operationId: row.operationId, trip: row.trip, plan: input.plan };
    }
    return { outcome: "conflict", reason: result === "update" || result === "already-saved" ? "revision-changed" : result };
  };

  const row = await read();
  if (!row || row.version !== 2) return finish(row);
  const decision = decide(row);
  if (decision !== "update") return finish(row, decision);

  const existing = row.trip.brief.personalPlans!.find(({ id }) => id === input.plan.id)!;
  const plan = { ...existing, title: input.plan.title, startsAt: input.plan.startsAt, location: input.plan.location, notes: input.plan.notes };
  const plans = JSON.stringify(row.trip.brief.personalPlans!.map((record) => record.id === plan.id ? plan : record));
  const revision = nextTripUpdatedAt(row.trip.updatedAt);
  const saved = await sql.transaction((tx) => [
    tx`select pg_advisory_xact_lock(hashtextextended(${tripId}, 0))`,
    tx`
      with changed as (
        update easyt_trips
        set brief = jsonb_set(document -> 'brief', '{personalPlans}', ${plans}::jsonb, true),
            document = jsonb_set(jsonb_set(document, '{brief,personalPlans}', ${plans}::jsonb, true),
              '{updatedAt}', to_jsonb(${revision}::text), true),
            updated_at = ${revision}
        where id = ${tripId} and owner_id = ${ownerId} and document ->> 'ownerId' = ${ownerId}
          and deleted_at is null and schema_version = 2 and document ->> 'schemaVersion' = '2'
          and document ->> 'updatedAt' = ${input.expectedRevision}
          and not exists (select 1 from morrovia_personal_plan_receipts r where r.owner_id = ${ownerId}
            and r.trip_id = ${tripId} and r.command_kind = 'edit' and r.operation_id = ${input.operationId}::uuid)
        returning id, owner_id, document
      ), baseline as (
        insert into morrovia_personal_plan_receipts (owner_id, trip_id, command_kind, operation_id, plan_id, intent_digest, applied_revision)
        select owner_id, id, 'creation', ${plan.id}::uuid, ${plan.id}::uuid, ${creationIntentDigest(existing)}, ${input.expectedRevision}::timestamptz
        from changed
        on conflict (owner_id, trip_id, command_kind, operation_id) do nothing
      ), ack as (
        insert into morrovia_personal_plan_receipts (owner_id, trip_id, command_kind, operation_id, plan_id, intent_digest, applied_revision)
        select owner_id, id, 'edit', ${input.operationId}::uuid, ${plan.id}::uuid, ${intent}, ${revision}::timestamptz from changed
        returning operation_id::text as "operationId"
      )
      select changed.document, ack."operationId" from changed cross join ack
    `,
  ]);
  const updated = (saved[1] as Array<TripDocumentRow & { operationId: string }>)[0];
  if (updated) return { outcome: "updated", operationId: updated.operationId, trip: requireReadableTripDocument(updated.document), plan };
  return finish(await read());
}

/**
 * Plan one approved listing without requesting provider inventory, making a
 * booking, or rerouting the trip. The calendar row and command receipt share
 * the same owner-scoped CAS transaction as the canonical document.
 */
export async function placeViatorActivityForOwner(
  ownerId: string, tripId: string, input: MobileViatorPlacement,
): Promise<MobileViatorPlacementResult> {
  if (!validMobileViatorOperation(input)) return { outcome: "conflict", reason: "operation-conflict" };
  const sql = getEasyTDatabase();
  const read = async () => {
    // One snapshot observes both the canonical effect and private receipt.
    const rows = (await sql`
      select trips.document, trips.schema_version as version,
        r.operation_id::text as "operationId", r.intent_digest as "intentDigest", r.idea_id as "ideaId", r.product_id as "productId"
      from easyt_trips trips
      left join morrovia_mobile_activity_receipts r on r.owner_id = trips.owner_id and r.trip_id = trips.id
        and r.operation_id = ${input.operationId}::uuid
      where trips.id = ${tripId} and trips.owner_id = ${ownerId} and trips.deleted_at is null
      limit 1
    `) as Array<TripDocumentRow & { version: number; operationId: string | null; intentDigest: string | null; ideaId: string | null; productId: string | null }>;
    const row = rows[0];
    if (!row) return null;
    const trip = requireReadableTripDocument(row.document);
    if (trip.id !== tripId || trip.ownerId !== ownerId) return null;
    const receipt: MobileViatorReceipt | null = row.operationId && row.intentDigest && row.ideaId && row.productId
      ? { operationId: row.operationId, intentDigest: row.intentDigest, ideaId: row.ideaId, productId: row.productId } : null;
    return { trip, version: row.version, receipt };
  };
  const snapshot = await read();
  if (!snapshot) return { outcome: "not-found" };
  if (snapshot.version !== 2) return { outcome: "conflict", reason: "schema-changed" };
  if (snapshot.receipt) return replayMobileViatorPlacement(snapshot.trip, input, snapshot.receipt);
  const prepared = prepareMobileViatorPlacement(snapshot.trip, input);
  if (prepared.outcome !== "ready") return prepared;

  const { trip, idea, originalDay, nextDay } = prepared;
  const brief = JSON.stringify(trip.brief), planItems = JSON.stringify(trip.planItems);
  const oldNotes = JSON.stringify(originalDay.notes), newNotes = JSON.stringify(nextDay.notes);
  const revision = nextTripUpdatedAt(snapshot.trip.updatedAt);
  const result = await sql.transaction((tx) => [
    tx`select pg_advisory_xact_lock(hashtextextended(${tripId}, 0))`,
    tx`
      with owned as materialized (
        select id, owner_id from easyt_trips
        where id = ${tripId} and owner_id = ${ownerId} and document ->> 'ownerId' = ${ownerId}
          and deleted_at is null and schema_version = 2 and document ->> 'schemaVersion' = '2'
          and document ->> 'updatedAt' = ${input.expectedRevision}
          and not exists (select 1 from morrovia_mobile_activity_receipts r where r.owner_id = ${ownerId}
            and r.trip_id = ${tripId} and r.operation_id = ${input.operationId}::uuid)
        for update
      ), calendar as materialized (
        select day.id, day.trip_id from easyt_plan_items day join owned on owned.id = day.trip_id
        where day.id = ${originalDay.id} and day.stop_id = ${originalDay.stopId} and day.plan_date = ${originalDay.date}
          and day.day_number = ${originalDay.dayNumber} and day.notes = ${oldNotes}::jsonb
        for update of day
      ), changed as (
        update easyt_trips trips
        set brief = ${brief}::jsonb,
            document = jsonb_set(jsonb_set(jsonb_set(trips.document, '{brief}', ${brief}::jsonb, true),
              '{planItems}', ${planItems}::jsonb, true), '{updatedAt}', to_jsonb(${revision}::text), true),
            updated_at = ${revision}
        from owned join calendar on calendar.trip_id = owned.id
        where trips.id = owned.id and trips.owner_id = owned.owner_id
        returning trips.id, trips.owner_id, trips.document
      ), synced as (
        update easyt_plan_items day set notes = ${newNotes}::jsonb
        from changed join calendar on calendar.trip_id = changed.id
        where day.id = calendar.id and day.trip_id = changed.id
        returning day.trip_id
      ), ack as (
        insert into morrovia_mobile_activity_receipts (owner_id, trip_id, operation_id, intent_digest, idea_id, product_id, applied_revision)
        select changed.owner_id, changed.id, ${input.operationId}::uuid, ${input.intentDigest}, ${idea.id}, ${idea.providerProductId}, ${revision}::timestamptz
        from changed join synced on synced.trip_id = changed.id
        returning operation_id::text as "operationId"
      )
      select changed.document, ack."operationId" from changed cross join ack
    `,
  ]);
  const updated = (result[1] as Array<TripDocumentRow & { operationId: string }>)[0];
  if (updated) {
    const acknowledged = replayMobileViatorPlacement(requireReadableTripDocument(updated.document), input, {
      operationId: updated.operationId, intentDigest: input.intentDigest, ideaId: idea.id, productId: idea.providerProductId,
    });
    return acknowledged.outcome === "already-saved" ? { ...acknowledged, outcome: "added" } : acknowledged;
  }

  const current = await read();
  if (!current) return { outcome: "not-found" };
  if (current.version !== 2) return { outcome: "conflict", reason: "schema-changed" };
  if (current.receipt) return replayMobileViatorPlacement(current.trip, input, current.receipt);
  return { outcome: "conflict", reason: current.trip.updatedAt === input.expectedRevision ? "calendar-sync-conflict" : "revision-changed" };
}

/** Save a mapped possibility, never a booking. No normalized day rows, notes or providers are touched. */
export async function planMobileStayForOwner(
  ownerId: string, tripId: string, input: MobileStayPlan,
): Promise<MobileStayPlanResult> {
  if (!validMobileStayOperation(input)) return { outcome:"conflict", reason:"operation-conflict" };
  const sql = getEasyTDatabase();
  const read = async () => {
    const rows = (await sql`
      select trips.document, trips.schema_version as version,
        r.operation_id::text as "operationId", r.intent_digest as "intentDigest", r.stay_id as "stayId", r.pin_id as "pinId", r.effect_digest as "effectDigest",
        latest.operation_id::text as "previousOperation", latest.intent_digest as "previousIntent",
        latest.stay_id as "previousStayId", latest.pin_id as "previousPinId", latest.effect_digest as "previousEffect"
      from easyt_trips trips
      left join morrovia_mobile_stay_receipts r on r.owner_id = trips.owner_id and r.trip_id = trips.id
        and r.operation_id = ${input.operationId}::uuid
      left join lateral (
        select prior.operation_id, prior.intent_digest, prior.stay_id, prior.pin_id, prior.effect_digest
        from morrovia_mobile_stay_receipts prior
        where prior.owner_id = trips.owner_id and prior.trip_id = trips.id and prior.stop_id = ${input.stopId}
        order by prior.applied_revision desc limit 1
      ) latest on true
      where trips.id = ${tripId} and trips.owner_id = ${ownerId} and trips.deleted_at is null
      limit 1
    `) as Array<TripDocumentRow & { version: number; operationId: string | null; intentDigest: string | null; stayId: string | null;
      pinId: string | null; effectDigest: string | null; previousOperation: string | null; previousIntent: string | null;
      previousStayId: string | null; previousPinId: string | null; previousEffect: string | null }>;
    const row = rows[0];
    if (!row) return null;
    const trip = requireReadableTripDocument(row.document);
    if (trip.id !== tripId || trip.ownerId !== ownerId) return null;
    const receipt: MobileStayReceipt | null = row.operationId && row.intentDigest && row.stayId && row.pinId && row.effectDigest
      ? { operationId:row.operationId,intentDigest:row.intentDigest,stayId:row.stayId,pinId:row.pinId,effectDigest:row.effectDigest } : null;
    const previous: MobileStayReceipt | null = row.previousOperation && row.previousIntent && row.previousStayId && row.previousPinId && row.previousEffect
      ? { operationId:row.previousOperation,intentDigest:row.previousIntent,stayId:row.previousStayId,pinId:row.previousPinId,effectDigest:row.previousEffect } : null;
    return { trip,version:row.version,receipt,previous };
  };
  const snapshot = await read();
  if (!snapshot) return { outcome:"not-found" };
  if (snapshot.version !== 2) return { outcome:"conflict",reason:"schema-changed" };
  if (snapshot.receipt) return replayMobileStay(snapshot.trip,input,snapshot.receipt);
  const prepared = prepareMobileStay(snapshot.trip,input,snapshot.previous);
  if (prepared.outcome !== "ready") return prepared;

  const { trip,stay,pin,effectDigest } = prepared;
  const revision = nextTripUpdatedAt(snapshot.trip.updatedAt);
  const bookings = JSON.stringify(trip.brief.bookings), pins = JSON.stringify(trip.brief.mapPins);
  const result = await sql.transaction((tx) => [
    tx`select pg_advisory_xact_lock(hashtextextended(${tripId}, 0))`,
    tx`
      with changed as (
        update easyt_trips
        set brief = jsonb_set(jsonb_set(document -> 'brief', '{bookings}', ${bookings}::jsonb, true), '{mapPins}', ${pins}::jsonb, true),
          document = jsonb_set(jsonb_set(jsonb_set(document, '{brief,bookings}', ${bookings}::jsonb, true),
            '{brief,mapPins}', ${pins}::jsonb, true), '{updatedAt}', to_jsonb(${revision}::text), true),
          updated_at = ${revision}
        where id = ${tripId} and owner_id = ${ownerId} and document ->> 'ownerId' = ${ownerId}
          and deleted_at is null and schema_version = 2 and document ->> 'schemaVersion' = '2'
          and document ->> 'updatedAt' = ${input.expectedRevision}
          and not exists (select 1 from morrovia_mobile_stay_receipts r where r.owner_id = ${ownerId} and r.trip_id = ${tripId}
            and r.operation_id = ${input.operationId}::uuid)
        returning id, owner_id, document
      ), ack as (
        insert into morrovia_mobile_stay_receipts (owner_id,trip_id,operation_id,intent_digest,stop_id,stay_id,pin_id,effect_digest,applied_revision)
        select owner_id,id,${input.operationId}::uuid,${input.intentDigest},${input.stopId},${stay.id},${pin.id},${effectDigest},${revision}::timestamptz
        from changed returning operation_id::text as "operationId"
      )
      select changed.document, ack."operationId" from changed cross join ack
    `,
  ]);
  const saved = (result[1] as Array<TripDocumentRow & {operationId:string}>)[0];
  if (saved) {
    const verified = replayMobileStay(requireReadableTripDocument(saved.document),input,{
      operationId:saved.operationId,intentDigest:input.intentDigest,stayId:stay.id,pinId:pin.id,effectDigest,
    });
    return verified.outcome === "already-saved" ? { ...verified,outcome:"planned" } : verified;
  }
  const current = await read();
  if (!current) return { outcome:"not-found" };
  if (current.version !== 2) return { outcome:"conflict",reason:"schema-changed" };
  if (current.receipt) return replayMobileStay(current.trip,input,current.receipt);
  return { outcome:"conflict",reason:"revision-changed" };
}

/** Save the traveller's declaration only. No supplier confirmation, provider lookup or route rewrite. */
export async function markMobileTransportForOwner(
  ownerId: string, tripId: string, input: MobileTransportMarkInput,
): Promise<MobileTransportMarkResult> {
  if (!readMobileTransportMarkInput(input)) return {outcome:"conflict",reason:"operation-conflict"};
  const sql = getEasyTDatabase(), intentDigest = mobileTransportMarkIntentDigest(input);
  const read = async () => {
    const rows = (await sql`
      select trips.document, trips.schema_version as version,
        r.operation_id::text as "operationId", r.intent_digest as "intentDigest", r.booking_id as "bookingId", r.effect_digest as "effectDigest"
      from easyt_trips trips
      left join morrovia_mobile_transport_receipts r on r.owner_id = trips.owner_id and r.trip_id = trips.id
        and r.operation_id = ${input.operationId}::uuid
      where trips.id = ${tripId} and trips.owner_id = ${ownerId} and trips.deleted_at is null
      limit 1
    `) as Array<TripDocumentRow & {version:number;operationId:string|null;intentDigest:string|null;bookingId:string|null;effectDigest:string|null}>;
    const row = rows[0];
    if (!row) return null;
    const trip = requireReadableTripDocument(row.document);
    if (trip.id !== tripId || trip.ownerId !== ownerId) return null;
    const receipt: MobileTransportMarkReceipt | null = row.operationId && row.intentDigest && row.bookingId && row.effectDigest
      ? {operationId:row.operationId,intentDigest:row.intentDigest,bookingId:row.bookingId,effectDigest:row.effectDigest} : null;
    return {trip,version:row.version,receipt};
  };
  const snapshot = await read();
  if (!snapshot) return {outcome:"not-found"};
  if (snapshot.version !== 2) return {outcome:"conflict",reason:"schema-changed"};
  if (snapshot.receipt) return replayMobileTransportMark(snapshot.trip,input,snapshot.receipt);
  const prepared = prepareMobileTransportMark(snapshot.trip,input);
  if (prepared.outcome !== "ready") return prepared;

  const {booking,effectDigest} = prepared, revision = nextTripUpdatedAt(snapshot.trip.updatedAt);
  const bookings = JSON.stringify(prepared.trip.brief.bookings);
  const result = await sql.transaction((tx) => [
    tx`select pg_advisory_xact_lock(hashtextextended(${tripId}, 0))`,
    tx`
      with changed as (
        update easyt_trips
        set brief = jsonb_set(document -> 'brief', '{bookings}', ${bookings}::jsonb, true),
          document = jsonb_set(jsonb_set(document, '{brief,bookings}', ${bookings}::jsonb, true),
            '{updatedAt}', to_jsonb(${revision}::text), true), updated_at = ${revision}
        where id = ${tripId} and owner_id = ${ownerId} and document ->> 'ownerId' = ${ownerId}
          and deleted_at is null and schema_version = 2 and document ->> 'schemaVersion' = '2'
          and document ->> 'updatedAt' = ${input.expectedRevision}
          and not exists (select 1 from morrovia_mobile_transport_receipts r
            where r.owner_id = ${ownerId} and r.trip_id = ${tripId} and r.operation_id = ${input.operationId}::uuid)
        returning id, owner_id, document
      ), ack as (
        insert into morrovia_mobile_transport_receipts (owner_id,trip_id,operation_id,intent_digest,booking_id,effect_digest,applied_revision)
        select owner_id,id,${input.operationId}::uuid,${intentDigest},${booking.id},${effectDigest},${revision}::timestamptz
        from changed returning operation_id::text as "operationId"
      )
      select changed.document, ack."operationId" from changed cross join ack
    `,
  ]);
  const saved = (result[1] as Array<TripDocumentRow & {operationId:string}>)[0];
  if (saved) {
    const acknowledged = replayMobileTransportMark(requireReadableTripDocument(saved.document),input,{
      operationId:saved.operationId,intentDigest,bookingId:booking.id,effectDigest,
    });
    return acknowledged.outcome === "already-saved" ? {...acknowledged,outcome:"marked"} : acknowledged;
  }
  const current = await read();
  if (!current) return {outcome:"not-found"};
  if (current.version !== 2) return {outcome:"conflict",reason:"schema-changed"};
  if (current.receipt) return replayMobileTransportMark(current.trip,input,current.receipt);
  return {outcome:"conflict",reason:"revision-changed"};
}

export type TripPromotionResult = {
  trip: EasyTTrip;
  outcome: "promoted" | "already-canonical" | "conflict";
  conflictReason?: TripPromotionConflictReason;
};

/**
 * Claim one browser-local document for an authenticated owner. The insert-only
 * boundary is deliberately separate from ordinary edits: after an ID exists in
 * cloud storage, that cloud row wins and promotion can never update it.
 */
export async function promoteTripForOwner(
  ownerId: string,
  trip: EasyTTrip,
): Promise<TripPromotionResult> {
  if (!canPromoteTripForOwner(trip, ownerId)) {
    throw new Error("Trip ownership mismatch.");
  }

  const sql = getEasyTDatabase();
  const routedTrip = await resolveTripTransferJourneys(prepareTripDocumentForWrite(withoutMobileViatorOperationMarkers(withoutMobileStayMarkers(withoutMobileTransportMarkReceipts(withoutPersonalPlans(trip))))));
  const document = canonicalTripForOwner(ownerId, routedTrip);
  const documentJson = JSON.stringify(document);
  const transactionResults = await sql.transaction((tx) => [
    // Serialize promotion attempts for one canonical ID. This makes concurrent
    // retries choose one insert without a check-then-write race.
    tx`select pg_advisory_xact_lock(hashtextextended(${document.id}, 0))`,
    // Keep the candidate once in transaction-local state instead of repeating
    // a potentially large trip JSON parameter for every normalized child row.
    tx`select set_config('morrovia.promotion_document', ${documentJson}, true), set_config('morrovia.promotion_won', 'false', true)`,
    tx`
      with inserted as (insert into easyt_trips (
        id, owner_id, title, start_date, end_date, travellers, status,
        pace, currency, brief, document, schema_version, created_at, updated_at, deleted_at
      ) values (
        ${document.id}, ${ownerId}, ${document.title}, ${document.startDate}, ${document.endDate},
        ${document.travellers}, ${document.status}, ${document.brief.pace}, ${document.currency},
        ${JSON.stringify(document.brief)}, current_setting('morrovia.promotion_document')::jsonb, ${document.schemaVersion},
        ${document.createdAt}, ${document.updatedAt}, null
      )
      on conflict (id) do nothing
      returning id)
      select id, set_config('morrovia.promotion_won', 'true', true) from inserted
    `,
    tx`
      delete from easyt_recommendations
      where trip_id = ${document.id}
        and exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.promotion_won', true) = 'true'
            and document = current_setting('morrovia.promotion_document')::jsonb
        )
    `,
    tx`
      delete from easyt_plan_items
      where trip_id = ${document.id}
        and exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.promotion_won', true) = 'true'
            and document = current_setting('morrovia.promotion_document')::jsonb
        )
    `,
    tx`
      delete from easyt_legs
      where trip_id = ${document.id}
        and exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.promotion_won', true) = 'true'
            and document = current_setting('morrovia.promotion_document')::jsonb
        )
    `,
    tx`
      delete from easyt_stops
      where trip_id = ${document.id}
        and exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.promotion_won', true) = 'true'
            and document = current_setting('morrovia.promotion_document')::jsonb
        )
    `,
    ...document.stops.map(
      (stop) => tx`
        insert into easyt_stops (
          id, trip_id, stop_order, name, country, latitude, longitude,
          arrival_date, departure_date, nights
        )
        select
          ${stop.id}, ${document.id}, ${stop.order}, ${stop.name}, ${stop.country},
          ${stop.latitude}, ${stop.longitude}, ${stop.arrivalDate}, ${stop.departureDate}, ${stop.nights}
        where exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.promotion_won', true) = 'true'
            and document = current_setting('morrovia.promotion_document')::jsonb
        )
      `,
    ),
    ...document.legs.map(
      (leg) => {
        const endpoint = normalizedLegEndpoints(document.id, leg);
        return tx`
        insert into easyt_legs (
          id, trip_id, from_stop_id, to_stop_id,
          from_endpoint_id, to_endpoint_id, from_endpoint_kind, to_endpoint_kind,
          mode, distance_km,
          duration_minutes, provider, route_metadata
        )
        select
          ${leg.id}, ${document.id}, ${endpoint.fromStopId}, ${endpoint.toStopId},
          ${endpoint.fromEndpointId}, ${endpoint.toEndpointId}, ${endpoint.fromEndpointKind}, ${endpoint.toEndpointKind},
          ${leg.mode},
          ${leg.distanceKm}, ${leg.durationMinutes}, ${leg.provider}, ${JSON.stringify(leg.routeMetadata)}
        where exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.promotion_won', true) = 'true'
            and document = current_setting('morrovia.promotion_document')::jsonb
        )
        `;
      },
    ),
    ...document.planItems.map(
      (item) => tx`
        insert into easyt_plan_items (
          id, trip_id, stop_id, day_number, plan_date, item_type, title,
          reason, notes, starts_at, ends_at, booking_url, latitude, longitude
        )
        select
          ${item.id}, ${document.id}, ${item.stopId}, ${item.dayNumber}, ${item.date},
          ${item.type}, ${item.title}, ${item.reason}, ${JSON.stringify(item.notes)},
          ${item.startsAt}, ${item.endsAt}, ${item.bookingUrl}, ${item.latitude}, ${item.longitude}
        where exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.promotion_won', true) = 'true'
            and document = current_setting('morrovia.promotion_document')::jsonb
        )
      `,
    ),
    ...document.recommendations.map(
      (recommendation) => tx`
        insert into easyt_recommendations (
          id, trip_id, rule, severity, message, proposed_change, status
        )
        select
          ${recommendation.id}, ${document.id}, ${recommendation.rule}, ${recommendation.severity},
          ${recommendation.message}, ${JSON.stringify(recommendation.proposedChange)}, ${recommendation.status}
        where exists (
          select 1 from easyt_trips
          where id = ${document.id} and owner_id = ${ownerId}
            and deleted_at is null and current_setting('morrovia.promotion_won', true) = 'true'
            and document = current_setting('morrovia.promotion_document')::jsonb
        )
      `,
    ),
  ]);

  const inserted = (transactionResults[2] as Array<{ id: string }>)[0];
  const rows = (await sql`
    select owner_id, document, deleted_at,
      document = ${documentJson}::jsonb as matches
    from easyt_trips
    where id = ${document.id}
    limit 1
  `) as Array<{
    owner_id: string;
    document: unknown;
    deleted_at: string | null;
    matches: boolean;
  }>;
  const stored = rows[0];
  if (!stored || stored.owner_id !== ownerId) {
    throw new Error("Trip ownership mismatch.");
  }
  const storedTrip = requireReadableTripDocument(stored.document);
  if (inserted) return { trip: storedTrip, outcome: "promoted" };
  return {
    trip: storedTrip,
    ...decideExistingTripPromotion(trip, storedTrip, {
      exactMatch: stored.matches,
      cloudDeleted: Boolean(stored.deleted_at),
    }),
  };
}

export async function archiveTripForOwner(ownerId: string, tripId: string) {
  const trip = await getTripForOwner(ownerId, tripId);
  if (!trip) return null;
  return saveTripForOwner(ownerId, { ...trip, status: "archived",
    archivedFromStatus: trip.status === "planned" ? "planned" : trip.archivedFromStatus ?? "draft" });
}

export async function restoreTripForOwner(ownerId: string, tripId: string) {
  const trip = await getTripForOwner(ownerId, tripId);
  if (!trip) return null;
  const { archivedFromStatus, ...document } = trip;
  return saveTripForOwner(ownerId, { ...document, status: archivedFromStatus === "planned" ? "planned" : "draft" });
}

export async function duplicateTripForOwner(
  ownerId: string,
  tripId: string,
): Promise<EasyTTrip | null> {
  const source = await getTripForOwner(ownerId, tripId);
  if (!source) return null;

  return copyTripForOwner(ownerId, source, `${source.title} copy`);
}

async function copyTripForOwner(
  ownerId: string,
  source: EasyTTrip,
  title: string,
): Promise<EasyTTrip> {
  const now = new Date().toISOString();
  const id = randomUUID();
  const duplicate = duplicateTripDocument(source, { id, now, nextId: randomUUID, title });

  const result = await promoteTripForOwner(ownerId, duplicate);
  if (result.outcome === "conflict") {
    throw new Error("Unable to create a unique trip copy.");
  }
  return result.trip;
}

export async function createTripGift(
  sender: { id: string; email: string; name?: string | null },
  tripId: string,
  recipientEmail: string,
  note?: string | null,
  idempotencyKey?: string,
) {
  const source = await getTripForOwner(sender.id, tripId);
  if (!source) return null;

  const sql = getEasyTDatabase();
  if (idempotencyKey && (idempotencyKey.length < 16 || idempotencyKey.length > 200 || !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey))) {
    throw new Error("Invalid trip invitation request key.");
  }
  const secret = getEasyTAuthSecret();
  if (idempotencyKey && !secret) throw new Error("Morrovia authentication is not configured.");
  const token = idempotencyKey
    ? createHmac("sha256", secret!).update(`trip-gift-v1\0${sender.id}\0${idempotencyKey}`).digest("base64url")
    : randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now);
  expiresAt.setDate(expiresAt.getDate() + 14);
  const normalizedRecipient = recipientEmail.trim().toLowerCase();
  const normalizedNote = note?.trim().slice(0, 500) || null;
  const gift = {
    id: randomUUID(),
    token,
    tripTitle: source.title,
    recipientEmail: normalizedRecipient,
    note: normalizedNote,
    expiresAt: expiresAt.toISOString(),
    created: true,
  };

  const inserted = (await sql`
    insert into easyt_trip_gifts (
      id, trip_id, sender_id, recipient_email, note, token_hash, status, expires_at
    ) values (
      ${gift.id}, ${tripId}, ${sender.id}, ${gift.recipientEmail}, ${gift.note},
      ${tokenHash(token)}, 'pending', ${gift.expiresAt}
    )
    on conflict (token_hash) do nothing
    returning id
  `) as Array<{ id: string }>;
  if (inserted[0]) return gift;

  const existing = (await sql`
    select id, trip_id as "tripId", recipient_email as "recipientEmail", note, expires_at as "expiresAt"
    from easyt_trip_gifts
    where token_hash = ${tokenHash(token)} and sender_id = ${sender.id}
    limit 1
  `) as Array<{ id: string; tripId: string; recipientEmail: string; note: string | null; expiresAt: string }>;
  const previous = existing[0];
  if (!previous
    || previous.tripId !== tripId
    || previous.recipientEmail.toLowerCase() !== normalizedRecipient
    || previous.note !== normalizedNote) {
    throw new Error("Trip invitation request key was already used.");
  }
  return {
    id: previous.id,
    token,
    tripTitle: source.title,
    recipientEmail: previous.recipientEmail,
    note: previous.note,
    expiresAt: previous.expiresAt,
    created: false,
  };
}

async function getGiftRow(token: string): Promise<GiftRow | null> {
  const sql = getEasyTDatabase();
  const rows = (await sql`
    select
      gifts.id,
      gifts.trip_id,
      gifts.sender_id,
      gifts.recipient_email,
      gifts.note,
      gifts.token_hash,
      gifts.status,
      gifts.claimed_by,
      gifts.claimed_trip_id,
      gifts.expires_at,
      users.name as sender_name,
      users.email as sender_email,
      trips.title as trip_title,
      trips.document
    from easyt_trip_gifts gifts
    join easyt_users users on users.id = gifts.sender_id
    join easyt_trips trips on trips.id = gifts.trip_id
    where gifts.token_hash = ${tokenHash(token)}
      and trips.deleted_at is null
    limit 1
  `) as GiftRow[];
  return rows[0] ?? null;
}

export async function getTripGiftPreview(
  token: string,
): Promise<EasyTGiftPreview | null> {
  const gift = await getGiftRow(token);
  if (!gift) return null;
  const expired = new Date(gift.expires_at).getTime() < Date.now();
  return {
    tripTitle: gift.trip_title,
    senderName: gift.sender_name || gift.sender_email.split("@")[0],
    recipientEmail: gift.recipient_email,
    note: gift.note,
    status: expired && gift.status === "pending" ? "expired" : gift.status,
    expiresAt: gift.expires_at,
  };
}

export async function claimTripGift(
  token: string,
  recipient: { id: string; email: string; name?: string | null },
): Promise<{ trip: EasyTTrip; alreadyClaimed: boolean } | null> {
  const gift = await getGiftRow(token);
  if (!gift) return null;
  if (gift.recipient_email.toLowerCase() !== recipient.email.toLowerCase()) {
    throw new Error("This invitation was sent to a different email address.");
  }
  if (gift.status === "claimed" && gift.claimed_by === recipient.id && gift.claimed_trip_id) {
    const existing = await getTripForOwner(recipient.id, gift.claimed_trip_id);
    if (existing) return { trip: existing, alreadyClaimed: true };
  }
  if (gift.status !== "pending") throw new Error("This invitation is no longer available.");
  if (new Date(gift.expires_at).getTime() < Date.now()) {
    const sql = getEasyTDatabase();
    await sql`update easyt_trip_gifts set status = 'expired' where id = ${gift.id}`;
    throw new Error("This invitation has expired.");
  }
  const giftTrip = requireReadableTripDocument(gift.document);

  await ensureEasyTUser(recipient.id, recipient.email, recipient.name);
  const trip = await copyTripForOwner(recipient.id, giftTrip, gift.trip_title);
  const sql = getEasyTDatabase();
  const updated = (await sql`
    update easyt_trip_gifts
    set status = 'claimed', claimed_by = ${recipient.id}, claimed_trip_id = ${trip.id}, claimed_at = now()
    where id = ${gift.id} and status = 'pending'
    returning id
  `) as Array<{ id: string }>;
  if (!updated[0]) {
    await deleteTripForOwner(recipient.id, trip.id);
    throw new Error("This invitation has already been claimed.");
  }
  return { trip, alreadyClaimed: false };
}

export async function deleteTripForOwner(ownerId: string, tripId: string) {
  const sql = getEasyTDatabase();
  await sql`
    update easyt_trips
    set deleted_at = now(), updated_at = now()
    where id = ${tripId} and owner_id = ${ownerId} and deleted_at is null
  `;
}
