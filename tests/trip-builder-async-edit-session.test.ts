import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { canonicalRouteFixture } from './fixtures/batch14-route-documents.ts';
import { requireReadableTripDocument } from '../lib/easyt/trip-document.ts';
import { normalizeLegacyGeneratedDayContext } from '../lib/easyt/itinerary-generated-context.ts';
import { routeProjectionInputKey } from '../lib/easyt/trip-route-intent.ts';
import { builderRecommendationProjection } from '../lib/easyt/trip-builder-recommendations.ts';
import { canonicalTripForOwner } from '../lib/easyt/trip-promotion.ts';
import { nextTripUpdatedAt } from '../lib/easyt/trip-continuity.ts';
import { readBuilderInputDraft, writeBuilderInputDraft } from '../lib/easyt/trip-builder-input-draft.ts';
import { saveTripRecoveryToStorage, loadTripRecoveryFromStorage, acknowledgeTripBuildSaveInStorage, markTripRecoveryStateInStorage } from '../lib/easyt/storage.ts';
import { createBuilderEditSession } from '../lib/easyt/trip-builder-edit-session.ts';
import type { CanonicalEasyTTrip } from '../lib/easyt/trip.ts';
import type { BuilderProjectionResponse } from '../lib/easyt/trip-builder-reconciliation.ts';
import type { BuilderReconciliationRequest } from '../lib/easyt/trip-builder-edit-session.ts';
import type { AsyncBuilderEditSessionOptions } from '../lib/easyt/trip-builder-async-edit-session.ts';
import { builderNightsCommand } from '../lib/easyt/trip-builder-handler-contract.ts';
import { reconcileBuilderDependencies } from '../lib/easyt/trip-builder-reconciliation.ts';
import { geographicallyReady, guardTripRoutingGeometry } from '../lib/easyt/geographic-binding.ts';
import { transferAssessmentForLeg } from '../lib/easyt/planning-evidence-presentation.ts';
import { requestCanonicalTransferResolution, completedTransferResolutionLeg } from '../lib/easyt/transfer-resolution-client.ts';
import { qualifiedA17TripFixture } from './fixtures/batch14-a17-trip.ts';
import { tripNightsBetween, allocateTripNights } from '../lib/easyt/night-allocation.ts';
import { canBuildTrip } from '../lib/easyt/can-build-trip.ts';
import { acceptedGeographicPlace, stopGeographicPlace } from '../lib/easyt/geographic-binding.ts';
import type { JourneyEndpointPlace } from '../lib/easyt/trip.ts';
import { EasyTTripPersistenceError } from '../lib/easyt/trip-persistence-error.ts';

const loaded = import('../lib/easyt/trip-builder-async-edit-session.ts').catch((cause: NodeJS.ErrnoException) => {
  if (cause.code === 'ERR_MODULE_NOT_FOUND') return null; throw cause;
});
async function api() { const result = await loaded; assert.ok(result, 'Async Builder edit session must be implemented'); return result; }
class MemoryStorage {
  values = new Map<string, string>();
  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const tick = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
function verifiedFixturePlace(place:JourneyEndpointPlace) {
 const verified=acceptedGeographicPlace(place,{...place,providerId:`fixture:${place.name}`,placeType:'city',routability:'direct_destination'},'endpoint');
 assert.ok(verified,'fixture geography must satisfy the unchanged production verifier');return verified;
}
function fixture() { const trip = requireReadableTripDocument(normalizeLegacyGeneratedDayContext(canonicalRouteFixture()));
  const start=verifiedFixturePlace({name:'London',country:'United Kingdom',canonicalPlaceId:'place:london',coordinates:[-0.1276,51.5072]});
  trip.brief.intent.route.origin=start;
  Object.assign(trip.brief,{origin:start.name,originCountry:start.country,originCanonicalPlaceId:start.canonicalPlaceId,originProviderId:start.providerId,originCoordinates:start.coordinates});
  trip.stops=trip.stops.map(stop=>{const place=verifiedFixturePlace(stopGeographicPlace(stop));return {...stop,providerId:place.providerId,geographicBinding:place.geographicBinding}});
  trip.brief.intent.route.projectionInputKey = routeProjectionInputKey(trip); return trip; }
const budget = { kind: 'budget', budget: 'high' } as const;
const origin = { kind: 'origin', place: verifiedFixturePlace({ name: 'Paris', canonicalPlaceId: 'place:paris', country: 'France', coordinates: [2.35, 48.85] }) } as const;
function response(request: BuilderReconciliationRequest): BuilderProjectionResponse {
  return { scope: request.scope, inputKey: request.inputKey, requestId: request.requestId, dispatched: request.dispatched,
    results: request.dispatched.map(unit => ({ ...unit, phase: 'complete' })),
    legs: request.trip.legs.filter(leg => request.dispatched.some(unit => unit.kind === 'leg' && unit.targetId === leg.id)),
    recommendationProjections: request.dispatched.filter(unit => unit.kind === 'recommendation').map(unit => builderRecommendationProjection(request.trip, unit.targetId, [])) };
}
async function harness(input: { initialTrip?: CanonicalEasyTTrip; owner?: string | null; storage?: MemoryStorage } = {}) {
  const initialTrip = input.initialTrip ?? fixture(), ownerId = input.owner === undefined ? initialTrip.ownerId : input.owner;
  const storage = input.storage ?? new MemoryStorage(); let owner = ownerId;
  let recoveryGate: ReturnType<typeof deferred<void>> | null = null, draftGate: ReturnType<typeof deferred<void>> | null = null;
  let ackGate: ReturnType<typeof deferred<void>> | null = null, failRecovery = false, failDraft = false, cacheFails = false;
  const timers: { callback: () => void; delay: number; active: boolean }[] = [];
  const writes: { trip: CanonicalEasyTTrip; result: ReturnType<typeof deferred<CanonicalEasyTTrip>> }[] = [];
  const projections: { request: BuilderReconciliationRequest; signal: AbortSignal; result: ReturnType<typeof deferred<BuilderProjectionResponse>> }[] = [];
  const deviceWrites: { trip: CanonicalEasyTTrip; options: Parameters<AsyncBuilderEditSessionOptions['saveRecovery']>[1] }[] = [];
  const options: AsyncBuilderEditSessionOptions = {
    initialTrip, initialRecovery: loadTripRecoveryFromStorage(storage, initialTrip.id, ownerId), getOwnerId: () => owner,
    readDraft: async (trip, scope) => readBuilderInputDraft(storage, trip, scope),
    writeDraft: async (trip, draft, scope, guard) => {
      const gate = draftGate; if (gate) await gate.promise;
      if (guard && !guard.isCurrent()) return { ok: false, reason: 'stale' };
      if (failDraft) return { ok: false, reason: 'storage' };
      return writeBuilderInputDraft(storage, trip, draft, scope);
    },
    saveRecovery: async (trip, metadata) => {
      deviceWrites.push({ trip, options: metadata }); const gate = recoveryGate; if (gate) await gate.promise;
      if (!metadata.isCurrent() || failRecovery || failDraft) return { stored: false, handle: metadata.replace ?? { ownerId: metadata.ownerId, tripId: trip.id, writeId: 'refused' }, blockedByExistingRecovery: false, failureReason: 'device-unavailable' };
      // Synthetic atomic callback: no fault or guard can occur between these synchronous writes.
      const result = saveTripRecoveryToStorage(storage, trip, metadata);
      if (result.stored) assert.equal(writeBuilderInputDraft(storage, trip, metadata.draft, metadata.ownerId).ok, true);
      return result;
    },
    acknowledgeRecovery: async (reviewed, canonical, handle) => {
      const gate = ackGate; if (gate) await gate.promise;
      if (cacheFails) return { outcome: 'storage-failed', remainingRecovery: loadTripRecoveryFromStorage(storage, initialTrip.id, ownerId), accountAcknowledged: true, cacheStored: false };
      return { ...acknowledgeTripBuildSaveInStorage(storage, reviewed, canonical, handle), accountAcknowledged: true, cacheStored: true };
    },
    markRecoveryState: async (handle, state) => markTripRecoveryStateInStorage(storage, handle, state),
    persistAccount: (trip) => { const result = deferred<CanonicalEasyTTrip>(); writes.push({ trip: requireReadableTripDocument(trip), result }); return result.promise; },
    reconcile: (request, signal) => { const result = deferred<BuilderProjectionResponse>(); projections.push({ request, signal, result }); return result.promise; },
    now: () => '2026-10-12T00:00:00.000Z',
    schedule: (callback, delay) => { const timer = { callback, delay, active: true }; timers.push(timer); return () => { timer.active = false; }; },
  };
  const session = await (await api()).createAsyncBuilderEditSession(options);
  return { session, options, storage, deviceWrites, writes, projections,
    holdRecovery() { recoveryGate = deferred<void>(); return recoveryGate; }, holdDraft() { draftGate = deferred<void>(); return draftGate; }, holdAck() { ackGate = deferred<void>(); return ackGate; },
    failRecovery() { failRecovery = true; }, failDraft() { failDraft = true; }, failCache() { cacheFails = true; }, rotate(value: string | null) { owner = value; },
    recovery: () => loadTripRecoveryFromStorage(storage, initialTrip.id, ownerId),
    run: async (delay: number) => { for (const timer of [...timers]) if (timer.active && timer.delay === delay) { timer.active = false; timer.callback(); } await tick(); },
    ack: async (index: number) => { const write = writes[index]!; write.result.resolve(write.trip.ownerId === null ? requireReadableTripDocument(canonicalTripForOwner(ownerId!, write.trip, nextTripUpdatedAt(write.trip.updatedAt))) : { ...write.trip, updatedAt: nextTripUpdatedAt(write.trip.updatedAt) }); await tick(); },
  };
}
async function accept(h: Awaited<ReturnType<typeof harness>>, edit = budget as Parameters<typeof h.session.accept>[0]) {
  const result = await h.session.accept(edit, h.session.getSnapshot().inputRevision); assert.ok(result.ok); return h.session.getSnapshot();
}

test('session-scoped automatic deferral keeps explicit writes durable and resumes latest work once', async () => {
  const h = await harness();
  const release = h.session.deferAutomaticWork();
  await accept(h, origin); await h.run(0); await h.session.resumeNecessaryWork();
  assert.equal(h.projections.length, 0); assert.equal(h.deviceWrites.length, 1);
  assert.deepEqual(h.recovery()?.trip, h.session.getSnapshot().trip);
  release(); release(); await h.run(0);
  assert.equal(h.projections.length, 1);
  h.projections[0]!.result.resolve(response(h.projections[0]!.request)); await tick();
  assert.equal(h.deviceWrites.length, 2); h.session.dispose();
});
for (const failed of [false, true]) test(`a ${failed ? 'rejected' : 'successful'} response during deferral cannot write a projection`, async () => {
  const h = await harness(); await accept(h, origin); const before = h.session.getSnapshot().trip;
  const work = h.session.resumeNecessaryWork(); await tick(); const release = h.session.deferAutomaticWork();
  if (failed) h.projections[0]!.result.reject(new Error('synthetic provider failure'));
  else h.projections[0]!.result.resolve(response(h.projections[0]!.request));
  await work; assert.equal(h.deviceWrites.length, 1); assert.deepEqual(h.session.getSnapshot().trip, before);
  release(); await h.run(0); assert.equal(h.projections.length, 2);
  h.projections[1]!.result.resolve(response(h.projections[1]!.request)); await tick();
  assert.equal(h.deviceWrites.length, 2); h.session.dispose();
});
for (const releaseDuringCleanup of [false, true]) test(`projection admission rechecks deferral before reservation${releaseDuringCleanup ? ' and preserves release during cleanup' : ''}`, async () => {
  const h = await harness(); await accept(h, origin);
  const work = h.session.resumeNecessaryWork(); await tick();
  let release: (() => void) | undefined, acquired = false, released = false;
  const unsubscribe = h.session.subscribe(() => {
    if (!acquired && h.session.getSnapshot().saveState === 'device-saving') {
      acquired = true; release = h.session.deferAutomaticWork();
    } else if (acquired && !released && releaseDuringCleanup && h.session.getSnapshot().saveState !== 'device-saving') {
      released = true; release!();
    }
  });
  h.projections[0]!.result.resolve(response(h.projections[0]!.request)); await work;
  assert.equal(acquired, true, 'the response was admitted before deferral acquired in device queue publication');
  assert.equal(h.deviceWrites.length, 1, 'an unreserved optional write must not start while held');
  unsubscribe(); release!(); await h.run(0);
  assert.equal(h.projections.length, 2, 'release must survive the older wrapper cleanup without another edit');
  await h.run(0); assert.equal(h.projections.length, 2);
  h.projections[1]!.result.resolve(response(h.projections[1]!.request)); await tick(); h.session.dispose();
});

test('deferral preserves an already reserved projection save and explicit acceptance waits for its readback', async () => {
  const h = await harness(); await accept(h, origin);
  const work = h.session.resumeNecessaryWork(); await tick(); const gate = h.holdRecovery();
  h.projections[0]!.result.resolve(response(h.projections[0]!.request)); await tick();
  assert.equal(h.deviceWrites.length, 2); const reserved = h.deviceWrites[1]!.options;
  const release = h.session.deferAutomaticWork(); let settled = false;
  const nextOrigin = { kind: 'origin', place: verifiedFixturePlace({ name: 'Berlin', country: 'Germany', canonicalPlaceId: 'place:berlin', coordinates: [13.405, 52.52] }) } as const;
  const explicit = h.session.accept(nextOrigin, h.session.getSnapshot().inputRevision).then(result => { settled = true; return result; });
  await tick(); assert.equal(settled, false); assert.equal(reserved.isCurrent(), true);
  gate.resolve(); await work; assert.ok((await explicit).ok);
  assert.equal(h.deviceWrites.length, 3); assert.deepEqual(h.recovery()?.trip, h.session.getSnapshot().trip);
  release(); await h.run(0); assert.equal(h.projections.length, 2); h.session.dispose();
});

test('deferral release while a reserved write remains pending wakes current work after it finishes', async () => {
  const h = await harness(); await accept(h, origin); const work = h.session.resumeNecessaryWork(); await tick();
  const gate = h.holdRecovery(); h.projections[0]!.result.resolve(response(h.projections[0]!.request)); await tick();
  const release = h.session.deferAutomaticWork(); release(); await h.run(0);
  assert.equal(h.projections.length, 1); gate.resolve(); await work; await h.run(0);
  assert.deepEqual(h.recovery()?.trip, h.session.getSnapshot().trip);
  h.session.dispose();
});

test('deferral is instance-owned, idempotent, and cannot strand a replacement or erase newer raw input', async () => {
  const h = await harness(); const first = h.session.deferAutomaticWork(), second = h.session.deferAutomaticWork();
  await accept(h, origin); await h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' newest raw input ' });
  first(); first(); await h.run(0); assert.equal(h.projections.length, 0);
  second(); await h.run(0); assert.equal(h.projections.length, 1);
  assert.equal(h.projections[0]!.request.scope.inputRevision, h.session.getSnapshot().inputRevision);
  assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' newest raw input ');
  const oldRelease = h.session.deferAutomaticWork(); const replacement = await harness({ initialTrip: h.session.getSnapshot().trip });
  h.rotate('other-owner'); h.session.dispose(); oldRelease(); await replacement.run(0);
  assert.equal(replacement.projections.length, 1); replacement.session.dispose();
});

test('hydration awaits authoritative draft read and rejects an owner change during the read', async () => {
  const h = await harness(), gate = deferred<ReturnType<typeof readBuilderInputDraft>>(); let owner = 'owner-a', settled = false;
  const pending = (await api()).createAsyncBuilderEditSession({ ...h.options, getOwnerId: () => owner, readDraft: () => gate.promise }).then(value => { settled = true; return value; });
  await tick(); assert.equal(settled, false); owner = 'owner-b'; gate.resolve({ kind: 'empty' });
  await assert.rejects(pending, /scope|owner|expired/i); h.session.dispose();
});
test('held device transaction cannot advance accepted trip, Undo retention or account queue', async () => {
  const h = await harness(), before = h.session.getSnapshot(), frame = h.session.captureStructuralSnapshot(false), gate = h.holdRecovery();
  const pending = h.session.accept(budget, before.inputRevision); await tick();
  assert.equal(h.session.getSnapshot().acceptedRevision, 0); assert.deepEqual(h.session.getSnapshot().trip, before.trip);
  assert.equal(h.session.getSnapshot().saveState, 'device-saving'); assert.equal(h.session.retainStructuralSnapshot(frame, 1), false);
  await h.run(450); assert.equal(h.writes.length, 0); assert.equal(h.recovery(), null);
  const write = h.deviceWrites[0]!; assert.equal(Object.isFrozen(write.trip), true); assert.equal(Object.isFrozen(write.options.draft), true);
  assert.deepEqual(write.options.canonicalBase, before.trip); assert.equal(write.options.isCurrent(), true);
  gate.resolve(); assert.ok((await pending).ok); assert.equal(h.session.getSnapshot().acceptedRevision, 1); assert.deepEqual(h.recovery()?.trip, h.session.getSnapshot().trip);
  assert.equal(h.session.retainStructuralSnapshot(frame, 1), true); await h.run(450); assert.equal(h.writes.length, 1); h.session.dispose();
});
test('atomic accepted edit consumes only its exact raw field after durable verification', async () => {
  const h = await harness(); await h.session.updateDraft({ binding: { kind: 'origin' }, raw: '  Paris  ' });
  await h.session.updateDraft({ binding: { kind: 'destination-add' }, raw: ' unrelated bytes ' }); const gate = h.holdRecovery();
  const pending = h.session.accept(origin, h.session.getSnapshot().inputRevision, { binding: { kind: 'origin' }, raw: '  Paris  ' }); await tick();
  assert.deepEqual(h.session.getSnapshot().draft.fields.map(field => field.raw), ['  Paris  ', ' unrelated bytes ']);
  assert.deepEqual(h.deviceWrites[0]!.options.draft.fields.map(field => field.raw), [' unrelated bytes ']);
  gate.resolve(); assert.ok((await pending).ok); assert.deepEqual(h.session.getSnapshot().draft.fields.map(field => field.raw), [' unrelated bytes ']);
  assert.deepEqual(readBuilderInputDraft(h.storage, h.session.getSnapshot().trip), { kind: 'readable', draft: h.session.getSnapshot().draft }); h.session.dispose();
});
for (const change of ['owner', 'dispose'] as const) test(`held accepted edit rejects ${change} change and preserves raw bytes`, async () => {
  const h = await harness(); await h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' retained raw ' }); const before = h.session.getSnapshot(), bytes = new Map(h.storage.values), gate = h.holdRecovery();
  const pending = h.session.accept(budget, before.inputRevision); await tick();
  if (change === 'owner') h.rotate('owner-b'); else h.session.dispose();
  assert.equal(h.deviceWrites[0]!.options.isCurrent(), false); gate.resolve(); assert.deepEqual(await pending, { ok: false, reason: 'stale-source' });
  assert.equal(h.session.getSnapshot().acceptedRevision, 0); assert.deepEqual(h.session.getSnapshot().trip, before.trip); assert.equal(h.recovery(), null);
  assert.deepEqual(h.storage.values, bytes); h.session.dispose();
});
test('held raw input is visible in memory but stays pending and cannot release cloud saving', async () => {
  const h = await harness(); await accept(h); const before = new Map(h.storage.values), gate = h.holdDraft();
  const pending = h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' unfinished raw ' }); await tick();
  assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' unfinished raw '); assert.equal(h.session.getSnapshot().saveState, 'device-saving'); assert.deepEqual(h.storage.values, before);
  await h.run(450); assert.equal(h.writes.length, 0); gate.resolve(); assert.equal(await pending, true); await h.run(450); assert.equal(h.writes.length, 1); h.session.dispose();
});
test('failed atomic draft retention keeps accepted document and unconsumed raw bytes', async () => {
  const h = await harness(); await h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' exact raw ' }); const before = h.session.getSnapshot(), bytes = new Map(h.storage.values); h.failDraft();
  assert.deepEqual(await h.session.accept(origin, before.inputRevision, { binding: { kind: 'origin' }, raw: ' exact raw ' }), { ok: false, reason: 'storage' });
  assert.deepEqual(h.session.getSnapshot().trip, before.trip); assert.deepEqual(h.session.getSnapshot().draft, before.draft); assert.deepEqual(h.storage.values, bytes); assert.equal(h.writes.length, 0); h.session.dispose();
});
test('stale projection response cannot start a durable write after a newer raw input', async () => {
  const h = await harness(); await accept(h, origin); await h.run(0); const work = h.projections.at(-1)!; assert.ok(work);
  await h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' newer unaccepted origin ' }); const before = h.session.getSnapshot(), writes = h.deviceWrites.length;
  work.result.resolve(response(work.request)); await tick(); assert.equal(h.deviceWrites.length, writes); assert.deepEqual(h.session.getSnapshot().trip, before.trip); assert.equal(work.signal.aborted, true); h.session.dispose();
});
test('reserved projection finishes its canonical commit while preserving newer input and refusing stale feedback', async () => {
  const h = await harness(); await accept(h, origin); await h.run(0); const work = h.projections.at(-1)!, before = h.session.getSnapshot(), gate = h.holdRecovery();
  work.result.resolve(response(work.request)); await tick(); assert.equal(h.session.getSnapshot().acceptedRevision, before.acceptedRevision); assert.equal(h.deviceWrites.length, 2);
  const pending = h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' changed during projection ' }); gate.resolve(); await pending; await tick();
  assert.equal(h.session.getSnapshot().acceptedRevision,before.acceptedRevision+1); assert.deepEqual(h.recovery()?.trip,h.session.getSnapshot().trip);
  assert.deepEqual(h.session.getSnapshot().transferAssessments,[]); assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' changed during projection '); h.session.dispose();
});
test('held exact ACK serializes a later edit and never retires its new recovery', async () => {
  const h = await harness(); await accept(h); await h.run(450); const gate = h.holdAck(); await h.ack(0);
  let finished=false;const pending=accept(h, { kind: 'travellers', travellers: 4 }).then(value=>{finished=true;return value;});
  await tick();assert.equal(finished,false,'later edit waits for the ACK/editor transaction');
  gate.resolve();const later=await pending,handle=h.recovery()!.writeId;
  await tick(); assert.equal(h.session.getSnapshot().trip.travellers, 4); assert.equal(h.session.getSnapshot().acceptedRevision, later.acceptedRevision); assert.equal(h.recovery()!.writeId, handle);
  await h.run(450); assert.equal(h.writes.length, 2); assert.equal(h.writes[1]!.trip.travellers, 4); assert.notEqual(h.writes[1]!.trip.updatedAt, fixture().updatedAt); await h.ack(1); assert.equal(h.session.getSnapshot().canonicalSaveState, 'cloud'); h.session.dispose();
});
test('exact account ACK remains account truth when optional canonical cache fails', async () => {
  const h = await harness(); await accept(h); h.failCache(); await h.run(450); await h.ack(0);
  assert.equal(h.session.getSnapshot().canonicalSaveState, 'cloud'); assert.equal(h.session.getSnapshot().error, null); assert.ok(h.recovery(), 'optional cache failure preserves source bytes');
  assert.equal(await h.session.flush(), true); h.session.dispose();
});
test('Undo remains awaited and carries CAS ancestry behind a held earlier save', async () => {
  const h = await harness(), frame = h.session.captureStructuralSnapshot(); await accept(h, { kind: 'remove-destination', intentId: 'intent:hiroshima' }); await h.run(450);
  await accept(h, { kind: 'structural-inverse', snapshot: frame }); await h.run(450); await h.ack(0);
  assert.equal(h.writes.length, 2); assert.deepEqual(h.writes[1]!.trip.stops.map(stop => stop.id), fixture().stops.map(stop => stop.id)); await h.ack(1); assert.equal(h.session.getSnapshot().canonicalSaveState, 'cloud'); h.session.dispose();
});
test('promotion remaps preserved raw input and a pre-promotion Undo frame after newer edits', async () => {
  const initial = fixture(); initial.ownerId = null; const h = await harness({ initialTrip: initial, owner: 'owner-a' });
  await accept(h); const saving = h.session.flush({ promoteOwnerless: true }); await tick(); const frame = h.session.captureStructuralSnapshot();
  await accept(h, { kind: 'remove-destination', intentId: 'intent:hiroshima' }); await accept(h, { kind: 'travellers', travellers: 4 });
  await h.session.updateDraft({ binding: { kind: 'nights', intentId: 'intent:kyoto', stopId: 'kyoto' }, raw: ' 3. ' }); await h.ack(0);
  assert.equal(h.session.getSnapshot().trip.ownerId, 'owner-a'); assert.equal(h.session.getSnapshot().trip.travellers, 4);
  assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' 3. '); assert.equal(h.session.getSnapshot().draft.fields[0]!.status, 'editable');
  await accept(h, { kind: 'structural-inverse', snapshot: frame }); await h.run(450); await h.ack(1); await tick();
  if (h.writes[2]) await h.ack(2); assert.equal(await saving, true); assert.equal(h.session.getSnapshot().trip.travellers, 4); assert.equal(h.session.getSnapshot().trip.stops.length, initial.stops.length); h.session.dispose();
});
test('raw discard retains bytes until its verified write and refuses failed discard', async () => {
  const h = await harness(); await h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' retained until discard ' }); const gate = h.holdDraft();
  const pending = h.session.discardDraft({ kind: 'origin' }); await tick(); assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' retained until discard ');
  gate.resolve(); assert.equal(await pending, true); assert.equal(h.session.getSnapshot().draft.fields.length, 0);
  await h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' failed discard preserved ' }); h.failDraft(); assert.equal(await h.session.discardDraft({ kind: 'origin' }), false); assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' failed discard preserved '); h.session.dispose();
});
test('the existing synchronous API retains immediate boolean and acceptance returns', async () => {
  const h = await harness(); const sync = createBuilderEditSession({ ...h.options,
    readDraft: (trip, scope) => readBuilderInputDraft(h.storage, trip, scope), writeDraft: (trip, draft, scope) => writeBuilderInputDraft(h.storage, trip, draft, scope),
    saveRecovery: (trip, metadata) => saveTripRecoveryToStorage(h.storage, trip, metadata), acknowledgeRecovery: (reviewed, canonical, handle) => acknowledgeTripBuildSaveInStorage(h.storage, reviewed, canonical, handle),
    markRecoveryState: (handle, state) => markTripRecoveryStateInStorage(h.storage, handle, state),
  });
  assert.equal(sync.updateDraft({ binding: { kind: 'origin' }, raw: ' sync stays sync ' }), true); const result = sync.accept(budget, sync.getSnapshot().inputRevision); assert.equal(result.ok, true); assert.equal(result instanceof Promise, false); sync.dispose(); h.session.dispose();
});

for (const failure of ['draft', 'recovery'] as const) test(`failed promotion ${failure} retention preserves exact ownerless recovery and raw input`, async () => {
  const initial = fixture(); initial.ownerId = null; const h = await harness({ initialTrip: initial, owner: 'owner-a' });
  await h.session.updateDraft({ binding: { kind: 'nights', intentId: 'intent:kyoto', stopId: 'kyoto' }, raw: ' preserved promotion raw ' }); await accept(h);
  const before = h.session.getSnapshot(), retained = h.recovery(); const saving = h.session.flush({ promoteOwnerless: true }); await tick();
  if (failure === 'draft') h.failDraft(); else h.failRecovery(); await h.ack(0); assert.equal(await saving, false);
  assert.deepEqual(h.session.getSnapshot().trip, before.trip); assert.deepEqual(h.session.getSnapshot().draft, before.draft); assert.equal(h.recovery()?.writeId, retained?.writeId); assert.deepEqual(h.recovery()?.trip, retained?.trip); h.session.dispose();
});
test('failed authoritative draft hydration cannot overwrite unknown raw bytes', async () => {
  const h = await harness(); const blocked = await (await api()).createAsyncBuilderEditSession({ ...h.options, readDraft: async () => ({ kind: 'error', reason: 'storage' }) });
  const before = new Map(h.storage.values); assert.equal((await blocked.accept(budget, 0)).ok, false); assert.equal(await blocked.updateDraft({ binding: { kind: 'origin' }, raw: ' cannot replace unread input ' }), false);
  assert.deepEqual(h.storage.values, before); assert.equal(h.deviceWrites.length, 0); blocked.dispose(); h.session.dispose();
});
test('projection retry awaits retained failure state without consuming independent raw input', async () => {
  const h = await harness(); await h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' retain during retry ' }); await accept(h, origin); await h.run(0);
  const work = h.projections.at(-1)!; work.result.resolve({ ...response(work.request), results: work.request.dispatched.map(unit => ({ ...unit, phase: 'failed', reason: 'unavailable' })) }); await tick();
  const before = h.session.getSnapshot(), unit = before.failedUnits[0]!; assert.ok(unit); const gate = h.holdRecovery(); const retrying = h.session.retryNecessaryUnit(unit); await tick();
  assert.equal(h.session.getSnapshot().acceptedRevision, before.acceptedRevision); assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' retain during retry '); gate.resolve(); assert.equal(await retrying, true);
  assert.ok(h.session.getSnapshot().pendingUnits.some(item => item.kind === unit.kind && item.targetId === unit.targetId)); assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' retain during retry '); h.session.dispose();
});
test('network retry keeps exact current handle and waits for async status before account submission', async () => {
  const h = await harness(); await accept(h); await h.run(450); h.writes[0]!.result.reject(new TypeError('offline')); await tick(); const retained = h.session.getSnapshot().recovery;
  assert.equal(h.session.getSnapshot().error?.category, 'network'); assert.equal(await h.session.retrySave(), true); await tick(); assert.equal(h.writes.length, 2); assert.deepEqual(h.session.getSnapshot().recovery, retained);
  await h.ack(1); assert.equal(await h.session.flush(), true); assert.equal(h.session.getSnapshot().canonicalSaveState, 'cloud'); h.session.dispose();
});

test('latest promotion is a durable identity continuation without a new accepted edit revision', async () => {
  const initial = fixture(); initial.ownerId = null; const h = await harness({ initialTrip: initial, owner: 'owner-a' }); await accept(h);
  const revision = h.session.getSnapshot().acceptedRevision, saving = h.session.flush({ promoteOwnerless: true }); await tick(); await h.ack(0);
  assert.equal(await saving, true); assert.equal(h.session.getSnapshot().acceptedRevision, revision); assert.equal(h.writes.length, 1); h.session.dispose();
});
test('pre-promotion Undo waits for held ACK journaling and retains durable remap', async () => {
  const initial = fixture(); initial.ownerId = null; const h = await harness({ initialTrip: initial, owner: 'owner-a' }); await accept(h);
  const frame = h.session.captureStructuralSnapshot(), gate = h.holdAck(), saving = h.session.flush({ promoteOwnerless: true }); await tick();
  await accept(h, { kind: 'remove-destination', intentId: 'intent:hiroshima' }); await h.ack(0);
  assert.equal(h.session.getSnapshot().trip.ownerId, 'owner-a');
  let finished=false;const pending=h.session.accept({ kind: 'structural-inverse', snapshot: frame }, h.session.getSnapshot().inputRevision).then(result=>{finished=true;return result;});
  await tick();assert.equal(finished,false);gate.resolve();const inverse=await pending;assert.equal(inverse.ok,true,JSON.stringify(inverse));
  await tick(); await h.run(450); if (h.writes[1]) await h.ack(1); if (h.writes[2]) await h.ack(2); await saving;
  assert.equal(h.session.getSnapshot().trip.stops.length, initial.stops.length); h.session.dispose();
});

test('an exact ACK waits for a held newer raw write instead of invalidating its durable continuation', async () => {
  const h = await harness(); await accept(h); await h.run(450); const gate = h.holdDraft();
  const typing = h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' newer raw across ACK ' }); await tick(); await h.ack(0);
  assert.equal(h.session.getSnapshot().draft.fields[0]!.raw, ' newer raw across ACK '); gate.resolve(); assert.equal(await typing, true);
  await tick(); const state = h.session.getSnapshot(); assert.equal(state.canonicalSaveState, 'cloud');
  assert.equal((readBuilderInputDraft(h.storage, state.trip) as { kind: 'readable'; draft: typeof state.draft }).draft.fields[0]!.raw, ' newer raw across ACK ');
  assert.equal(await h.session.flush(), true); h.session.dispose();
});

test('an explicitly unacknowledged result cannot claim account success despite optional cache status', async () => {
  const h = await harness(); await accept(h); const retained = h.recovery();
  h.options.acknowledgeRecovery = async () => ({ outcome: 'acknowledged', remainingRecovery: retained, accountAcknowledged: false, cacheStored: true });
  await h.run(450); await h.ack(0); assert.notEqual(h.session.getSnapshot().canonicalSaveState, 'cloud'); assert.ok(h.session.getSnapshot().error); assert.equal(h.recovery()?.writeId, retained?.writeId); h.session.dispose();
});

function builderDispatch(h: Awaited<ReturnType<typeof harness>>) {
  const source = readFileSync(new URL('../app/journey/new/trip-builder.tsx', import.meta.url), 'utf8');
  const start = source.includes('  const completeAcceptedBuilderEdit =') ? source.indexOf('  const completeAcceptedBuilderEdit =') : source.indexOf('  const dispatchAcceptedBuilderEdits =');
  const end = source.indexOf('  const updateDiscoveryPlanningState =', start);
  const changes: unknown[] = [], applied: unknown[] = [], errors: string[] = [];
  const ref = { current: h.session }, mounted = { current: true };
  const scope = { builderEditSessionRef: ref, builderMountedRef: mounted, activeBrowserOwnerIdRef: { current: h.session.getSnapshot().browserOwnerId },
    builderStructuralFeedback: () => ({ summary: 'remove_stop' }), captureStructuralChange: (summary: string, canonical: unknown) => ({ summary, canonical }),
    publishStructuralChange: (frame: unknown) => changes.push(frame), applyAcceptedBuilderDocument: (trip: unknown) => applied.push(trip),
    setCloudSaveError: (message: string) => errors.push(message), setSaveState: () => {},setEditNeedsReview(){},
    quotaFeedbackRef: { current: null }, get mountedBuilder() { return { session: h.session, snapshot: h.session.getSnapshot() }; },
    syncAction: 'retry', openSummaryEditor() {} };
  const retrySource = source.slice(source.indexOf('  const recoverFromSaveError ='), source.indexOf('  const recoveryActionLabel ='));
  const parsed = ts.createSourceFile('retry.tsx', retrySource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let retry = '';
  const find = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'recoverFromSaveError') retry = node.initializer!.getText(parsed); ts.forEachChild(node, find); }; find(parsed);
  const script = ts.transpileModule(source.slice(start, end) + `\nreturn { dispatch: dispatchAcceptedBuilderEdit, retry: ${retry} };`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const handlers = new Function('scope', `with(scope){${script}}`)(scope) as { dispatch(edit: Parameters<typeof h.session.accept>[0]): Promise<boolean>; retry(): Promise<void> };
  return { ...handlers, changes, applied, errors, mounted, ref };
}
function buildPersistence(h: Awaited<ReturnType<typeof harness>>, onAssessment?: (ordinal:number)=>Promise<void>) {
  const view = builderDispatch(h);
  const source = readFileSync(new URL('../app/journey/new/trip-builder.tsx', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('  const persistGeneratedTrip ='), source.indexOf('  const settleUnacknowledgedBuild ='));
  const effects:Array<()=>void>=[];let assessmentCount=0;
  const scope = { builderEditSessionRef: view.ref, builderMountedRef: view.mounted,
    activeBrowserOwnerIdRef: { current: h.session.getSnapshot().browserOwnerId },
    buildInvariant: { canBuildTrip: true }, dispatchAcceptedBuilderEdit: view.dispatch,
    sameRecoveryDocument: (a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b),
    pendingBuildAssessmentRef:{current:null},buildAssessmentRequestId:0,setBuildAssessmentRequestId(){},
    useEffect(effect:()=>void){effects.push(effect)},activeTripDocument:h.session.getSnapshot().trip,
    requestBuildAssessment: async (editor:typeof h.session,isCurrent?:()=>boolean)=>{
      const pending=requestAssessment(editor,isCurrent);if(onAssessment)await onAssessment(++assessmentCount);
      else {
        // Unrelated Build fixtures complete their simulated provider boundary;
        // explicit projection tests retain control through onAssessment.
        await h.run(0);
        for(const work of h.projections)if(!work.signal.aborted)work.result.resolve(response(work.request));
        await tick();
      }
      renderAssessment(editor);return pending;
    },
    builderBuildNavigationRef:{current:null},
    recordGeneratedTrip() {}, surfaceBuildConflict() {}, setCloudSaveError() {}, trackEvent() {}, analyticsTripSource: 'builder' };
  function renderAssessment(editor:typeof h.session){
      const trip=editor.getSnapshot().trip,nightAllocation=trip.brief.nightAllocation??allocateTripNights({totalNights:tripNightsBetween(trip.startDate,trip.endDate),stops:trip.stops});
      scope.activeTripDocument=trip;
      scope.buildInvariant=canBuildTrip({origin:trip.brief.intent.route.origin?.name??'',originCoordinates:trip.brief.intent.route.origin?.coordinates,
        journeyEnd:trip.brief.intent.route.journeyEnd,stops:trip.stops.map(s=>({...s,coordinates:[s.longitude!,s.latitude!] as [number,number]})),
        startDate:trip.startDate,endDate:trip.endDate,durationDays:tripNightsBetween(trip.startDate,trip.endDate)+1,
        nightAllocation,allocations:trip.brief.nightAllocations??Object.fromEntries(trip.stops.map(s=>[s.id,s.nights??0])),document:trip});
      effects[0]!();
  }
  h.session.subscribe(()=>queueMicrotask(()=>{if(scope.pendingBuildAssessmentRef.current)renderAssessment(h.session);}));
  const assessmentBody=source.slice(source.indexOf('  const requestBuildAssessment ='),source.indexOf('  const recordGeneratedTrip ='));
  const requestAssessment=new Function('scope',`with(scope){${ts.transpileModule(assessmentBody+'\nreturn requestBuildAssessment;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText}}`)(scope) as (editor:typeof h.session,isCurrent?:()=>boolean)=>Promise<unknown>;
  const navStart=source.indexOf('  const canOpenBuiltTrip =');
  // Before the fix there is no final navigation guard; actual callers below also lack it.
  const canOpen=navStart<0?()=>true:new Function('scope',`with(scope){${ts.transpileModule(source.slice(navStart,source.indexOf('  const settleUnacknowledgedBuild ='))+'\nreturn canOpenBuiltTrip;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText}}`)(scope) as (trip:CanonicalEasyTTrip)=>boolean;
  const script = ts.transpileModule(body + '\nreturn persistGeneratedTrip;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return { ...view, canOpen, persist: new Function('scope', `with(scope){${script}}`)(scope) as (request?: {editor: typeof h.session; barrier: ReturnType<typeof h.session.captureCommandBarrier>}) => Promise<CanonicalEasyTTrip | null> };
}
function nightAdjustment(h: Awaited<ReturnType<typeof harness>>) {
  const view = builderDispatch(h);
  const source = readFileSync(new URL('../app/journey/new/trip-builder.tsx', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('  const updateAllocatedDays ='), source.indexOf('  const beginRouteEdit ='));
  const script = ts.transpileModule(body + '\nreturn adjustAllocatedDays;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const adjust = new Function('scope', `with(scope){${script}}`)({ builderEditSessionRef: view.ref,
    builderMountedRef: view.mounted, activeBrowserOwnerIdRef: { current: h.session.getSnapshot().browserOwnerId },
    nightDeltaQueueRef: { current: null }, protectedBuilderStopIds: [], rememberStructuralChange() {},
    builderNightsCommand, tripNightsBetween, dispatchAcceptedBuilderEdit: view.dispatch }) as (id: string, delta: number) => Promise<void>;
  return { ...view, adjust };
}
function discoveryCheckpoint(h: Awaited<ReturnType<typeof harness>>, renderedTrip: CanonicalEasyTTrip,
  isCurrent: () => boolean = () => true) {
  const source = readFileSync(new URL('../app/journey/new/trip-builder.tsx', import.meta.url), 'utf8');
  const parsed = ts.createSourceFile('trip-builder.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let checkpoint = '', persist = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      if (node.name.getText(parsed) === 'checkpoint') checkpoint = node.initializer.getText(parsed);
      if (node.name.getText(parsed) === 'persistDeviceRecovery' && ts.isCallExpression(node.initializer)) persist = node.initializer.arguments[0]!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed); assert.ok(checkpoint); assert.ok(persist);
  const compile = (body: string, scope: object) => new Function('scope', `with(scope){${ts.transpileModule(`return (${body});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}}`)(scope);
  const ref = { current: h.session }, owner = { current: h.session.getSnapshot().browserOwnerId };
  const mounted = { current: true };
  const persistDeviceRecovery = compile(persist, { builderEditSessionRef: ref, builderMountedRef: mounted,
    activeBrowserOwnerIdRef: owner, sameRecoveryDocument: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b) });
  const run = compile(checkpoint, { confirmIsCurrent: isCurrent, builderEditSessionRef: ref, builderMountedRef: mounted,
    activeBrowserOwnerIdRef: owner, discoveryOwnersRef: { current: { trip: renderedTrip, persistDeviceRecovery } },
    receiptAcknowledgementRef: { current: null }, language: 'en',
    setDeviceRecoveryBlocked() {}, setDeviceStorageBlocked() {}, setSaveState() {}, setCloudSaveError() {} }) as () => Promise<boolean>;
  return run;
}
test('actual Discovery checkpoint verifies the accepted session document instead of a stale rendered owner ref', async () => {
  const h = await harness({ initialTrip: requireReadableTripDocument({ ...fixture(), ownerId: null }), owner: null });
  const rendered = h.session.getSnapshot().trip; await accept(h, budget);
  assert.equal(await discoveryCheckpoint(h, rendered)(), true);
  assert.equal(h.writes.length, 0); h.session.dispose();
});
test('actual Discovery checkpoint refuses a newer raw input while projection readback is pending', async () => {
  const { h, gate } = await heldGuestProjection();
  const pending = discoveryCheckpoint(h, h.session.getSnapshot().trip)(); await tick();
  const raw = h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' newer checkpoint raw ' }); gate.resolve(); await raw;
  assert.equal(await pending, false);
  assert.equal(h.session.getSnapshot().draft.fields[0]?.raw, ' newer checkpoint raw ');
  assert.equal(h.writes.length, 0); h.session.dispose();
});
test('actual Discovery checkpoint cannot confirm after its view retires during readback', async () => {
  const { h, gate } = await heldGuestProjection(); let current = true;
  const pending = discoveryCheckpoint(h, h.session.getSnapshot().trip, () => current)(); await tick();
  current = false; gate.resolve(); assert.equal(await pending, false);
  assert.equal(h.writes.length, 0); h.session.dispose();
});
test('actual Discovery checkpoint cannot acknowledge a different rendered trip scope', async () => {
  const h = await harness({ initialTrip: requireReadableTripDocument({ ...fixture(), ownerId: null }), owner: null });
  const other = requireReadableTripDocument({ ...h.session.getSnapshot().trip, id: 'different-trip' });
  assert.equal(await discoveryCheckpoint(h, other)(), false);
  assert.equal(h.deviceWrites.length, 0); assert.equal(h.writes.length, 0); h.session.dispose();
});
test('actual night controls retain two rapid activations across awaited device acceptance', async () => {
  const h = await harness({ initialTrip: requireReadableTripDocument({ ...fixture(), ownerId: null }), owner: null });
  const view = nightAdjustment(h), stop = h.session.getSnapshot().trip.stops[0]!, gate = h.holdRecovery();
  const first = view.adjust(stop.id, 1), second = view.adjust(stop.id, 1); await tick(); gate.resolve();
  await Promise.all([first, second]);
  assert.equal(h.session.getSnapshot().trip.stops[0]!.nights, stop.nights! + 2);
  assert.equal(h.writes.length, 0); h.session.dispose();
});
test('reserved night activation finishes while newer raw input retires the queued second activation', async () => {
  const h = await harness({ initialTrip: requireReadableTripDocument({ ...fixture(), ownerId: null }), owner: null });
  const view = nightAdjustment(h), stop = h.session.getSnapshot().trip.stops[0]!, gate = h.holdRecovery();
  const first = view.adjust(stop.id, 1), second = view.adjust(stop.id, 1); await tick();
  const raw = h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' newer raw ' }); gate.resolve();
  await Promise.all([first, second, raw]);
  assert.equal(h.session.getSnapshot().trip.stops[0]!.nights, stop.nights! + 1);
  assert.equal(h.session.getSnapshot().draft.fields[0]?.raw, ' newer raw ');
  assert.equal(h.deviceWrites.length,1); assert.equal(h.writes.length, 0); h.session.dispose();
});
test('queued night activations stop after native refusal without an automatic second write', async () => {
  const h = await harness({ initialTrip: requireReadableTripDocument({ ...fixture(), ownerId: null }), owner: null });
  const view = nightAdjustment(h), stop = h.session.getSnapshot().trip.stops[0]!;
  h.failRecovery(); await Promise.all([view.adjust(stop.id, 1), view.adjust(stop.id, 1)]);
  assert.equal(h.deviceWrites.length, 1); assert.equal(h.session.getSnapshot().trip.stops[0]!.nights, stop.nights);
  assert.equal(h.writes.length, 0); h.session.dispose();
});
async function heldGuestProjection() {
  const initialTrip = requireReadableTripDocument({ ...fixture(), ownerId: null });
  const h = await harness({ initialTrip, owner: null });
  await accept(h, origin); await h.run(0);
  const work = h.projections.at(-1)!; assert.ok(work);
  const gate = h.holdRecovery(); work.result.resolve(response(work.request)); await tick();
  assert.equal(h.session.getSnapshot().canonicalSaveState, 'device-saving');
  return { h, gate };
}
test('accepted edit waits for the current projection readback without rebasing newer traveller input', async () => {
  const { h, gate } = await heldGuestProjection();
  const revision = h.session.getSnapshot().inputRevision;
  const pending = h.session.accept(budget, revision); await tick(); gate.resolve();
  assert.equal((await pending).ok, true);
  assert.equal(h.session.getSnapshot().inputRevision, revision + 1);
  assert.equal(h.writes.length, 0); h.session.dispose();
});
test('actual night decrement waits for projection readback without raising review or losing the click', async () => {
  const { h, gate } = await heldGuestProjection(), view = nightAdjustment(h);
  const stop = h.session.getSnapshot().trip.stops[0]!;
  const pending = view.adjust(stop.id, -1); await tick(); gate.resolve(); await pending;
  assert.equal(h.session.getSnapshot().trip.stops[0]!.nights, stop.nights! - 1);
  assert.ok(view.errors.every(message => !message));
  assert.equal(h.session.getSnapshot().error, null);
  assert.deepEqual(h.recovery()?.trip, h.session.getSnapshot().trip);
  h.session.dispose();
});
test('actual night decrement waits for account acknowledgement and retains exact device recovery', async () => {
  const h = await harness(); await accept(h); await h.run(450);
  const gate = h.holdAck(); await h.ack(0);
  const view = nightAdjustment(h), stop = h.session.getSnapshot().trip.stops[0]!;
  const pending = view.adjust(stop.id, -1); await tick(); gate.resolve(); await pending;
  assert.equal(h.session.getSnapshot().trip.stops[0]!.nights, stop.nights! - 1);
  assert.ok(view.errors.every(message => !message));
  assert.equal(h.session.getSnapshot().error, null);
  assert.deepEqual(h.recovery()?.trip, h.session.getSnapshot().trip);
  h.session.dispose();
});
test('actual Build waits for an in-flight projection commit before accepting planned status', async () => {
  const { h, gate } = await heldGuestProjection(), view = buildPersistence(h);
  const revision = h.session.getSnapshot().inputRevision;
  const pending = view.persist(); await tick(); gate.resolve();
  const saved = await pending;
  assert.equal(saved?.status, 'planned');
  assert.equal(saved?.brief.origin, 'Paris');
  assert.equal(h.session.getSnapshot().inputRevision, revision + 1);
  assert.equal(h.writes.length, 0, 'guest Build must not write an account');
  assert.equal(h.recovery()?.trip.status, 'planned'); h.session.dispose();
});
test('waiting Build cannot accept planned status after its mounted scope retires', async () => {
  const { h, gate } = await heldGuestProjection(), view = buildPersistence(h);
  const pending = view.persist(); await tick(); view.mounted.current = false; gate.resolve();
  assert.equal(await pending, null); assert.equal(h.session.getSnapshot().trip.status, 'draft');
  assert.equal(h.writes.length, 0); h.session.dispose();
});
test('waiting Build cannot cross an owner rotation during canonical readback', async () => {
  const { h, gate } = await heldGuestProjection(), view = buildPersistence(h);
  const pending = view.persist(); await tick(); h.rotate('different-owner'); gate.resolve();
  assert.equal(await pending, null); assert.equal(h.session.getSnapshot().trip.status, 'draft');
  assert.equal(h.writes.length, 0); h.session.dispose();
});
test('waiting Build preserves a newer unsubmitted raw input and refuses the stale request', async () => {
  const { h, gate } = await heldGuestProjection(), view = buildPersistence(h);
  const pending = view.persist(); await tick();
  const raw = h.session.updateDraft({ binding: { kind: 'origin' }, raw: ' newer raw origin ' });
  gate.resolve(); await raw;
  assert.equal(await pending, null); assert.equal(h.session.getSnapshot().trip.status, 'draft');
  assert.equal(h.session.getSnapshot().draft.fields[0]?.raw, ' newer raw origin ');
  assert.equal(h.writes.length, 0); h.session.dispose();
});
test('mounted Builder dispatch waits for durable acceptance before publishing Undo and success', async () => {
  const h = await harness(), view = builderDispatch(h), gate = h.holdRecovery();
  const pending = view.dispatch({ kind: 'remove-destination', intentId: 'intent:hiroshima' });
  assert.equal(pending instanceof Promise, true); await tick(); assert.equal(view.changes.length, 0); assert.equal(view.applied.length, 0);
  gate.resolve(); assert.equal(await pending, true); assert.equal(view.changes.length, 1); assert.equal(view.applied.length, 1); h.session.dispose();
});
test('mounted Builder dispatch cannot publish a completed acceptance after unmount', async () => {
  const h = await harness(), view = builderDispatch(h), gate = h.holdRecovery(); const pending = view.dispatch(budget); await tick();
  view.mounted.current = false; gate.resolve(); assert.equal(await pending, false); assert.equal(view.changes.length, 0); assert.equal(view.applied.length, 0); h.session.dispose();
});

test('mounted Builder preservation refuses a held acceptance instead of fabricating device durability', async () => {
  const h = await harness(), gate = h.holdRecovery(); const before = h.session.getSnapshot().trip;
  const pending = h.session.accept(budget, h.session.getSnapshot().inputRevision); await tick();
  const source = readFileSync(new URL('../app/journey/new/trip-builder.tsx', import.meta.url), 'utf8');
  const parsed = ts.createSourceFile('trip-builder.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'persistDeviceRecovery' && node.initializer && ts.isCallExpression(node.initializer)) callback = node.initializer.arguments[0]!.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  assert.ok(callback);
  const script = ts.transpileModule(`return (${callback});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const scope = { builderEditSessionRef: { current: h.session }, builderMountedRef: { current: true }, activeBrowserOwnerIdRef: { current: before.ownerId }, sameRecoveryDocument: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b) };
  const preserve = new Function('scope', `with(scope){${script}}`)(scope) as (trip: CanonicalEasyTTrip) => Promise<{ stored: boolean }>;
  assert.equal((await preserve(before)).stored, false); gate.resolve(); await pending; h.session.dispose();
});

// Regression: completion of an already-issued origin is not new traveller input.
test('actual Build follows an origin command issued before Build while its acceptance is pending', async () => {
  const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
  await h.session.updateDraft({binding:{kind:'origin'},raw:'Paris'});
  const gate=h.holdRecovery(),before=h.session.getSnapshot();
  const prior=h.session.accept(origin,before.inputRevision,{binding:{kind:'origin'},raw:'Paris'});await tick();
  const view=buildPersistence(h),building=view.persist();await tick();gate.resolve();
  assert.equal((await prior).ok,true);const saved=await building;
  assert.equal(saved?.status,'planned');assert.equal(saved?.brief.origin,'Paris');assert.equal(h.writes.length,0);h.session.dispose();
});

test('reserved accepted edit retains newer raw bytes with a revision above the committed draft', async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 await h.session.updateDraft({binding:{kind:'origin'},raw:'original raw'});
 const gate=h.holdRecovery(),command=h.session.accept(budget,h.session.getSnapshot().inputRevision);await tick();
 const newer=h.session.updateDraft({binding:{kind:'origin'},raw:'newer raw'});gate.resolve();
 const result=await command;assert.equal(result.ok,true);assert.equal(await newer,true);
 if(!result.ok)throw Error('Expected accepted receipt');
 assert.equal(h.session.isCommandReceiptCurrent(result.receipt),false);
 assert.ok(h.session.getSnapshot().inputRevision>result.receipt.committedDraft.inputRevision);
 assert.equal(h.session.getSnapshot().draft.fields[0]?.raw,'newer raw');
 const read=readBuilderInputDraft(h.storage,h.session.getSnapshot().trip);assert.equal(read.kind,'readable');
 if(read.kind==='readable')assert.equal(read.draft.fields[0]?.raw,'newer raw');h.session.dispose();
});
for(const interruption of ['later-command','prior-refusal','editor-replaced'] as const)test(`actual Build refuses ${interruption} while a prior origin is pending`,async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 const gate=h.holdRecovery(),prior=h.session.accept(origin,h.session.getSnapshot().inputRevision);await tick();
 const view=buildPersistence(h),building=view.persist();await tick();let later:Promise<unknown>|undefined;
 if(interruption==='later-command')later=h.session.accept(budget,h.session.getSnapshot().inputRevision);
 if(interruption==='prior-refusal')h.failRecovery();
 if(interruption==='editor-replaced')view.ref.current=null as unknown as typeof h.session;
 gate.resolve();await prior;await later;assert.equal(await building,null);assert.equal(h.session.getSnapshot().trip.status,'draft');assert.equal(h.writes.length,0);h.session.dispose();
});

test('actual Build retains the existing explicit ownerless promotion path from pending recovery',{timeout:5000},async()=>{
 const initial=requireReadableTripDocument({...fixture(),ownerId:null}),storage=new MemoryStorage();
 assert.equal(saveTripRecoveryToStorage(storage,initial,{ownerId:'owner-a'}).stored,true);
 const h=await harness({initialTrip:initial,owner:'owner-a',storage}),view=buildPersistence(h);
 const building=view.persist();for(let turn=0;turn<20&&!h.writes.length;turn++)await tick();assert.equal(h.writes.length,1,'Build must reach the existing explicit promotion flush');
 await h.ack(0);const built=await building;assert.equal(built?.ownerId,'owner-a');assert.equal(built?.status,'planned');h.session.dispose();
});
test('actual Build request retires when raw input changes before its effect starts',async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null}),view=buildPersistence(h);
 const request={editor:h.session,barrier:h.session.captureCommandBarrier()};
 await h.session.updateDraft({binding:{kind:'origin'},raw:'typed after Build click'});
 assert.equal(await view.persist(request),null);assert.equal(h.session.getSnapshot().trip.status,'draft');assert.equal(h.deviceWrites.length,0);h.session.dispose();
});
test('actual Build cannot navigate after newer raw input arrives during account flush',{timeout:5000},async()=>{
 const h=await harness(),view=buildPersistence(h),building=view.persist();for(let turn=0;turn<20&&!h.writes.length;turn++)await tick();assert.equal(h.writes.length,1);
 await h.session.updateDraft({binding:{kind:'origin'},raw:'newer during account flush'});await h.ack(0);
 assert.equal(await building,null);assert.equal(h.session.getSnapshot().draft.fields[0]?.raw,'newer during account flush');h.session.dispose();
});

// Independent implementation review regressions: each was RED on the reviewed diff.
test('discard queued behind a reserved commit settles against its accepted source', async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 await h.session.updateDraft({binding:{kind:'origin'},raw:'discard me'});
 const gate=h.holdRecovery(),command=h.session.accept(budget,h.session.getSnapshot().inputRevision);await tick();
 const discard=h.session.discardDraft({kind:'origin'});gate.resolve();assert.equal((await command).ok,true);
 assert.equal(await discard,true);assert.equal(h.session.getSnapshot().draft.fields.length,0);
 assert.equal(h.session.getSnapshot().saveState,'local');assert.equal(await h.session.flush(),true);
 assert.equal((await h.session.captureCommandBarrier().wait()).ok,true);h.session.dispose();
});
test('fresh Build can follow an obsolete retired command and a verified discard',async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 const command=h.session.accept(budget,h.session.getSnapshot().inputRevision);
 const raw=h.session.updateDraft({binding:{kind:'origin'},raw:'superseding raw'});
 assert.equal((await command).ok,false);assert.equal(await raw,true);
 assert.equal(await h.session.discardDraft({kind:'origin'}),true);assert.equal(h.session.getSnapshot().error,null);
 const built=await buildPersistence(h).persist();assert.equal(built?.status,'planned');h.session.dispose();
});
test('actual Build must reassess a pending origin clear after its acceptance',async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 const gate=h.holdRecovery(),command=h.session.accept({kind:'origin',place:null},h.session.getSnapshot().inputRevision);await tick();
 const built=buildPersistence(h).persist();gate.resolve();assert.equal((await command).ok,true);
 assert.equal(await built,null);assert.equal(h.session.getSnapshot().trip.status,'draft');assert.equal(h.writes.length,0);h.session.dispose();
});

test('guest Build retirement renders no account failure or unverified device assurance',async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 const gate=h.holdDraft(),writing=h.session.updateDraft({binding:{kind:'origin'},raw:'pending newer raw'});await tick();
 const source=readFileSync(new URL('../app/journey/new/trip-builder.tsx',import.meta.url),'utf8');
 const body=source.slice(source.indexOf('  const settleUnacknowledgedBuild ='),source.indexOf('  const openBuiltTrip ='));
 const scope:any={builderEditSessionRef:{current:h.session},setOpeningTrip(){},setSaveState(){},setBuildNeedsReview(value:boolean){scope.buildNeedsReview=value},
  setCloudSaveError(fn:any){scope.cloudSaveError=typeof fn==='function'?fn(''):fn},language:'en',buildNeedsReview:false,
  mountedBuilder:{snapshot:h.session.getSnapshot()},devicePersistenceOutcome:null,deviceStorageBlocked:false,deviceRecoveryBlocked:false,cloudConflictTrip:null,cloudAuthInterrupted:false};
 const script=ts.transpileModule(body+'\nsettleUnacknowledgedBuild();',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('scope',`with(scope){${script}}`)(scope);
 const parsed=ts.createSourceFile('builder.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);const props:Record<string,string>={};
 function visit(node:ts.Node){if(ts.isJsxSelfClosingElement(node)&&node.tagName.getText(parsed)==='MorroviaRecoveryFeedback'){
  for(const prop of node.attributes.properties)if(ts.isJsxAttribute(prop)&&['title','safety'].includes(prop.name.getText(parsed))&&prop.initializer&&ts.isJsxExpression(prop.initializer)&&prop.initializer.expression)props[prop.name.getText(parsed)]=prop.initializer.expression.getText(parsed);
 }ts.forEachChild(node,visit)}visit(parsed);
 const render=(value:string)=>new Function('scope',`with(scope){return (${value});}`)(scope);
 assert.doesNotMatch(render(props.title!),/account/i);assert.doesNotMatch(render(props.safety!),/safe on this device/i);
 assert.match(render(props.safety!),/keep this tab open/i);gate.resolve();await writing;h.session.dispose();
});

for(const change of ['none','document','revision','owner','unmount'] as const)test(`Build assessment publication is bound to its settled render: ${change}`,async()=>{
 const h=await harness(),source=readFileSync(new URL('../app/journey/new/trip-builder.tsx',import.meta.url),'utf8');
 const body=source.slice(source.indexOf('  const requestBuildAssessment ='),source.indexOf('  const recordGeneratedTrip ='));
 const effects:Array<()=>void>=[],snapshot=h.session.getSnapshot();
 const scope:any={pendingBuildAssessmentRef:{current:null},setBuildAssessmentRequestId(){},useEffect(effect:()=>void){effects.push(effect)},buildAssessmentRequestId:0,
  builderEditSessionRef:{current:h.session},builderMountedRef:{current:true},activeBrowserOwnerIdRef:{current:snapshot.browserOwnerId},activeTripDocument:snapshot.trip,
  buildInvariant:{canBuildTrip:true},sameRecoveryDocument:(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)};
 const script=ts.transpileModule(body+'\nreturn requestBuildAssessment;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const request=new Function('scope',`with(scope){${script}}`)(scope);const pending=request(h.session);
 if(change==='document')scope.activeTripDocument={...snapshot.trip,title:'a different rendered document'};
 if(change==='revision')await accept(h);
 if(change==='owner')scope.activeBrowserOwnerIdRef.current='owner-b';
 if(change==='unmount')scope.builderMountedRef.current=false;
 effects[0]!();if(change==='document'){let settled=false;void pending.then(()=>{settled=true;});await tick();assert.equal(settled,false,'a mismatched render grants no assessment');scope.activeTripDocument=snapshot.trip;effects[0]!();}const result=await pending;assert.equal(result!==null,change==='none'||change==='document');h.session.dispose();
});
test('discard superseded during its reserved write keeps newer raw and persists the higher revision',async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 await h.session.updateDraft({binding:{kind:'origin'},raw:'discard requested'});const gate=h.holdDraft();
 const discard=h.session.discardDraft({kind:'origin'});await tick();const raw=h.session.updateDraft({binding:{kind:'origin'},raw:'newest raw'});gate.resolve();
 await discard;assert.equal(await raw,true);assert.equal(h.session.getSnapshot().draft.fields[0]?.raw,'newest raw');
 assert.deepEqual(readBuilderInputDraft(h.storage,h.session.getSnapshot().trip),{kind:'readable',draft:h.session.getSnapshot().draft});
 assert.equal(h.session.getSnapshot().saveState,'local');h.session.dispose();
});

test('Build status refuses a source changed by projection after its assessment',async()=>{
 const {h,gate}=await heldGuestProjection(),before=h.deviceWrites.length;
 const command=h.session.accept({kind:'build-status'},h.session.getSnapshot().inputRevision);await tick();gate.resolve();
 assert.equal((await command).ok,false);assert.equal(h.session.getSnapshot().trip.status,'draft');
 assert.equal(h.deviceWrites.length,before,'a stale assessment cannot start a status write');h.session.dispose();
});

// Independent-recheck counterexamples: actual Build closure and assessment publication.
for(const outcome of ['failed','held'] as const)test(`Build assessment refuses ${outcome} projection persistence`,{timeout:5000},async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});await accept(h,origin);
 let held:ReturnType<typeof h.holdRecovery>|undefined,before:ReturnType<typeof h.session.getSnapshot>|undefined;const reached=deferred<void>();
 const view=buildPersistence(h,async ordinal=>{
  if(ordinal!==1)return;
  before=h.session.getSnapshot();await h.run(0);const work=h.projections.at(-1)!;assert.ok(work);
  if(outcome==='failed')h.failRecovery();else held=h.holdRecovery();
  work.result.resolve(response(work.request));await tick();
  assert.equal(h.session.getSnapshot().acceptedRevision,before.acceptedRevision);
  assert.deepEqual(h.session.getSnapshot().trip,before.trip);
  assert.equal(outcome==='failed'?h.session.getSnapshot().error?.deviceOutcome:h.session.getSnapshot().saveState,outcome==='failed'?'unknown':'device-saving');reached.resolve();
 });
 let settled=false;const building=view.persist().then(value=>{settled=true;return value;});await reached.promise;await tick();if(outcome==='held'){assert.equal(settled,false,'held persistence grants no navigation authority');held!.resolve();}const saved=await building;assert.equal(saved?.status??null,outcome==='held'?'planned':null);await tick();h.session.dispose();
});
function navigationEffect(h:Awaited<ReturnType<typeof harness>>,view:ReturnType<typeof buildPersistence>,interrupt:()=>Promise<void>,surface:'build'|'map'|'itinerary'){
 const source=readFileSync(new URL('../app/journey/new/trip-builder.tsx',import.meta.url),'utf8');
 const start=source.indexOf('    void (async () => {',source.indexOf(surface!=='map'?'    if (!buildRequested) return;':'        onOpenMap={() => {'));
 const end=source.indexOf('    })();',start);assert.ok(start>=0&&end>start);
 const body=source.slice(start+'    void (async () => {'.length,end),navigated:string[]=[];let settled=0;
 const scope={itineraryBuildTarget:{current:surface==='itinerary'?{tripId:h.session.getSnapshot().trip.id,ownerId:h.session.getSnapshot().browserOwnerId}:null},itineraryWorkspaceHref:(id:string)=>'/itinerary/'+id,builderBuildRequestRef:{current:null},persistGeneratedTrip:async()=>{const result=await view.persist();assert.ok(result);await interrupt();return result},
  hydratedOwnerScopeRef:{current:h.session.getSnapshot().browserOwnerId},activeBrowserOwnerIdRef:{current:h.session.getSnapshot().browserOwnerId},
  canUseHydratedTripScope:()=>true,canOpenBuiltTrip:view.canOpen,session:null,window:{location:{assign:(path:string)=>navigated.push(path)}},
  firstTripWorkspaceHref:(id:string)=>'/trip/'+id,mapWorkspaceHref:(id:string)=>'/map/'+id,tripSyncSignInPath:(id:string)=>'/sign-in/'+id,settleUnacknowledgedBuild(){settled++}};
 return {run:()=>new Function('scope',`with(scope){return (async()=>{${ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText}})();}`)(scope),navigated,get settled(){return settled}};
}
for(const surface of ['build','map','itinerary'] as const)for(const interruption of ['none','failed','held','new-raw','owner','unmount'] as const)test(`actual ${surface} navigation rechecks ${interruption} after the async persistence return`,{timeout:5000},async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});await accept(h,origin);
 const view=buildPersistence(h);let held:ReturnType<typeof h.holdRecovery>|undefined;
 const nav=navigationEffect(h,view,async()=>{
  if(interruption==='none')return;
  if(interruption==='owner'){h.rotate('owner-b');return;}
  if(interruption==='unmount'){view.mounted.current=false;return;}
  if(interruption==='new-raw'){await h.session.updateDraft({binding:{kind:'origin'},raw:'new intent after Build returned'});return;}
  // Required route work has completed before Build returns. A no-op discard
  // still owns a real device write without changing input or canonical revision.
  if(interruption==='failed')h.failDraft();else held=h.holdDraft();
  const writing=h.session.discardDraft({kind:'origin'});await tick();
  if(interruption==='failed')await writing;
 },surface);
 await nav.run();assert.equal(nav.navigated.length,interruption==='none'?1:0);assert.equal(nav.settled,interruption==='none'?0:1);
 if(interruption==='none')assert.equal(nav.navigated[0],(surface==='build'?'/trip/':surface==='map'?'/map/':'/itinerary/')+h.session.getSnapshot().trip.id);
 held?.resolve();await tick();h.session.dispose();
});
for(const input of ['unrelated','same-field','same-field-aba'] as const)test(`verified discard preserves only actual newer field intent: ${input}`,async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 const oldRaw='origin requested for discard';await h.session.updateDraft({binding:{kind:'origin'},raw:oldRaw});
 const gate=h.holdDraft(),discard=h.session.discardDraft({kind:'origin'});await tick();
 const raw=h.session.updateDraft({binding:input==='unrelated'?{kind:'destination-add'}:{kind:'origin'},raw:'new raw intent'});
 const back=input==='same-field-aba'?h.session.updateDraft({binding:{kind:'origin'},raw:oldRaw}):undefined;
 gate.resolve();assert.equal(await discard,true);await raw;if(back)assert.equal(await back,true);
 const state=h.session.getSnapshot();assert.equal(state.saveState,'local');
 assert.deepEqual(state.draft.fields.map(f=>({binding:f.binding,raw:f.raw})),[{binding:input==='unrelated'?{kind:'destination-add'}:{kind:'origin'},raw:input==='same-field-aba'?oldRaw:'new raw intent'}]);
 assert.deepEqual(readBuilderInputDraft(h.storage,state.trip),{kind:'readable',draft:state.draft});h.session.dispose();
});

for(const interruption of ['write-failure','owner'] as const)test(`unverified discard cannot remove input after ${interruption}`,async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});
 await h.session.updateDraft({binding:{kind:'origin'},raw:'keep until verified'});const durableBefore=readBuilderInputDraft(h.storage,h.session.getSnapshot().trip);
 const gate=h.holdDraft(),discard=h.session.discardDraft({kind:'origin'});await tick();
 const newer=h.session.updateDraft({binding:{kind:'destination-add'},raw:'new unrelated raw'});
 if(interruption==='write-failure')h.failDraft();else h.rotate('owner-b');gate.resolve();
 assert.equal(await discard,false);assert.equal(await newer,false);
 assert.deepEqual(h.session.getSnapshot().draft.fields.map(f=>f.raw),['keep until verified','new unrelated raw']);
 assert.deepEqual(readBuilderInputDraft(h.storage,h.session.getSnapshot().trip),durableBefore);h.session.dispose();
});


for(const boundary of [1,2])test(`Build assesses a healthy same-command projection at assessment ${boundary}`,{timeout:5000},async()=>{
 const h=await harness({initialTrip:requireReadableTripDocument({...fixture(),ownerId:null}),owner:null});await accept(h,origin);
 let assessed=false;
 const view=buildPersistence(h,async ordinal=>{
  if(ordinal===1){await h.run(0);const work=h.projections.at(-1)!;assert.ok(work);work.result.resolve(response(work.request));await tick();}
  if(ordinal===boundary){assessed=true;assert.equal(h.session.getSnapshot().pendingUnits.some(unit=>unit.kind!=='recommendation'),false);}
 });
 try{const saved=await view.persist();assert.equal(saved?.status,'planned');assert.equal(h.writes.length,0);assert.equal(assessed,true);}finally{h.session.dispose();}
});

/** Real production worker closure; only network boundaries are synthetic. */
function mountedReconciliationWorker(network: Record<string,unknown>) {
 const source=readFileSync(new URL('../app/journey/new/trip-builder.tsx',import.meta.url),'utf8');
 const start=source.indexOf('async function reconcileAcceptedBuilderRequest('),end=source.indexOf('function TripBuilderDocument()',start);
 assert.ok(start>=0&&end>start);
 const script=ts.transpileModule(source.slice(start,end)+'\nreturn reconcileAcceptedBuilderRequest;', {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 return new Function('scope',`with(scope){${script}}`)({reconcileBuilderDependencies,geographicallyReady,stopGeographicPlace,transferAssessmentForLeg,
  guardTripRoutingGeometry,requestCanonicalTransferResolution,completedTransferResolutionLeg,...network}) as AsyncBuilderEditSessionOptions['reconcile'];
}

test('mounted transfer work completes while ineligible generated recommendation lookup is held',async t=>{
 const h=await harness({initialTrip:requireReadableTripDocument(canonicalTripForOwner('owner-a',await qualifiedA17TripFixture()))}),held=deferred<void>();let transferCalls=0,recommendationCalls=0;
 h.options.reconcile=mountedReconciliationWorker({
  resolveBuilderRecommendation:async()=>{recommendationCalls++;await held.promise;throw Error('held optional recommendation');},
  fetch: t.mock.method(globalThis,'fetch',async(_url:any,init?:RequestInit)=>{transferCalls++;const body=JSON.parse(String(init?.body)) as {legs:CanonicalEasyTTrip['legs']};
   return Response.json({legs:body.legs,assessments:body.legs.map(leg=>({legId:leg.id,state:{retrieval:'completed',evidence:'conditional',retryable:false}}))});}),
 });
 try {
  await accept(h,{kind:'remove-destination',intentId:'intent:hue'});const before=h.session.getSnapshot();assert.ok(before.pendingUnits.some(unit=>unit.kind==='recommendation'));
  await h.run(0);await tick();
  assert.equal(transferCalls,1,'transfer request must not wait for discarded recommendation work');
  assert.equal(recommendationCalls,0,'route-only session must not launch ineligible generated work');
  assert.equal(h.session.getSnapshot().pendingUnits.some(unit=>unit.kind==='leg'),false);
  assert.ok(h.session.getSnapshot().pendingUnits.some(unit=>unit.kind==='recommendation'),'retain generated work without claiming completion');
  assert.deepEqual(h.session.getSnapshot().trip.planItems,before.trip.planItems);
  assert.deepEqual(h.session.getSnapshot().transferAssessments.map(item=>item.legId).sort(),
   before.pendingUnits.filter(unit=>unit.kind==='leg').map(unit=>unit.targetId).sort());
  await h.run(0);assert.equal(transferCalls,1,'remaining recommendation work cannot schedule another route request');
 } finally {held.resolve();h.session.dispose();await tick();}
});

test('route-only dispatch retains unavailable transfer evidence without automatic retry or invented timing',async t=>{
 const h=await harness({initialTrip:requireReadableTripDocument(canonicalTripForOwner('owner-a',await qualifiedA17TripFixture()))});let calls=0;
 h.options.reconcile=mountedReconciliationWorker({
  resolveBuilderRecommendation:()=>{throw Error('ineligible generated work must not run');},
  fetch:t.mock.method(globalThis,'fetch',async(_url:any,init?:RequestInit)=>{calls++;const {legs}=JSON.parse(String(init?.body)) as {legs:CanonicalEasyTTrip['legs']};
   return Response.json({legs:legs.map(leg=>({...leg,mode:'unknown',durationMinutes:null,headlineMinutes:null,doorToDoorMinutes:null})),
    assessments:legs.map(leg=>({legId:leg.id,state:{retrieval:'unavailable',evidence:'insufficient',reason:'configuration_unavailable',retryable:false}}))});}),
 });
 try {
  await accept(h,{kind:'remove-destination',intentId:'intent:hue'});const before=h.session.getSnapshot();
  await h.run(0);await tick();const state=h.session.getSnapshot();
  const expected=before.pendingUnits.filter(unit=>unit.kind==='leg').map(unit=>unit.targetId).sort();
  assert.deepEqual(state.failedUnits.filter(unit=>unit.kind==='leg').map(unit=>unit.targetId).sort(),expected);
  for(const id of expected){const leg=state.trip.legs.find(leg=>leg.id===id)!;assert.equal(leg.durationMinutes,null);assert.equal(leg.mode,'unknown');
   const assessment=transferAssessmentForLeg(state.transferAssessments,id);assert.equal(assessment?.reason,'configuration_unavailable');assert.equal(assessment?.retryable,false);}
  assert.deepEqual(state.trip.planItems,before.trip.planItems);assert.ok(state.pendingUnits.some(unit=>unit.kind==='recommendation'));
  await h.run(0);assert.equal(calls,1);
 }finally{h.session.dispose();}
});

test('raw input during held ACK stays visible and persists after canonical installation',async()=>{
 const h=await harness();await accept(h);await h.run(450);const gate=h.holdAck();await h.ack(0);
 let finished=false;const typing=h.session.updateDraft({binding:{kind:'origin'},raw:'new input during ACK'}).then(value=>{finished=true;return value;});
 await tick();assert.equal(finished,false);assert.equal(h.session.getSnapshot().draft.fields[0]!.raw,'new input during ACK');
 gate.resolve();assert.equal(await typing,true);assert.equal(h.session.getSnapshot().draft.fields[0]!.raw,'new input during ACK');
 assert.equal(h.session.getSnapshot().trip.ownerId,'owner-a');assert.equal(h.session.getSnapshot().error,null);h.session.dispose();
});

test('queued date intent settles and remains device-durable after ACK timeout rejection',async()=>{
 const h=await harness();await accept(h);const gate=deferred<void>();
 h.options.acknowledgeRecovery=async()=>{await gate.promise;throw new Error('Synthetic ACK readback timeout');};
 await h.run(450);await h.ack(0);let finished=false;
 const pending=h.session.accept({kind:'dates',startDate:'2026-10-11',endDate:'2026-10-19'},h.session.getSnapshot().inputRevision).then(value=>{finished=true;return value;});
 await tick();assert.equal(finished,false);gate.resolve();const result=await pending;await tick();
 assert.equal(result.ok,true);assert.equal(h.session.getSnapshot().trip.startDate,'2026-10-11');assert.equal(h.recovery()!.trip.startDate,'2026-10-11');
 assert.notEqual(h.session.getSnapshot().saveState,'cloud');assert.ok(h.session.getSnapshot().error);assert.equal(h.writes.length,1);h.session.dispose();
});

// Exact imported workbook after failed lookup: use the same session action as the row's Try again.
import { philippinesImportFixture } from './fixtures/philippines-import.ts';
import { assessSpreadsheetImportTransfers } from '../lib/easyt/spreadsheet-import-transfers.ts';
import { transportAssessmentState } from '../lib/easyt/itinerary-transport-agenda.ts';
async function failedImportFixture() {
  const failed = await assessSpreadsheetImportTransfers(philippinesImportFixture(), new AbortController().signal,
    async () => ({ ok: false, reason: 'invalid-input' }));
  return requireReadableTripDocument(JSON.parse(JSON.stringify(canonicalTripForOwner('owner-a', failed, nextTripUpdatedAt(failed.updatedAt)))));
}
for (const outcome of ['success', 'failure', 'rejection'] as const) test(`import manual retry ${outcome}: one request, honest terminal state and durable reopen`, async () => {
  const initialTrip=await failedImportFixture(), h=await harness({initialTrip});
  await h.run(0); assert.equal(h.projections.length,0,'failed import must not auto-retry');
  const unit=h.session.getSnapshot().failedUnits[0]!; assert.ok(unit);
  assert.equal(await h.session.retryNecessaryUnit(unit),true);
  assert.equal(await h.session.retryNecessaryUnit(unit),false,'repeated click cannot requeue pending work');
  await h.run(0); assert.equal(h.projections.length,1);
  const work=h.projections[0]!;
  assert.deepEqual(work.request.dispatched.map(u=>u.targetId),[unit.targetId]);
  if(outcome==='rejection')work.result.reject(Error('synthetic offline'));
  else work.result.resolve({...response(work.request),results:work.request.dispatched.map(u=>({...u,phase:outcome==='failure'?'failed' as const:'complete' as const,...(outcome==='failure'?{reason:'unavailable' as const}:{})}))});
  await tick();await h.run(0);assert.equal(h.projections.length,1,'terminal result does not create a retry loop');
  const snapshot=h.session.getSnapshot();
  assert.equal(snapshot.failedUnits.length,outcome==='success'?4:5);assert.equal(snapshot.pendingUnits.length,0);
  assert.deepEqual(snapshot.trip.stops,initialTrip.stops);assert.deepEqual(snapshot.trip.legs,initialTrip.legs);
  const saving=h.session.flush();await tick();assert.equal(h.writes.length,1);await h.ack(0);assert.equal(await saving,true);
  const canonical=h.session.getSnapshot().trip;h.session.dispose();
  const reopened=await harness({initialTrip:canonical,storage:h.storage});
  assert.equal(reopened.session.getSnapshot().failedUnits.length,outcome==='success'?4:5);
  assert.deepEqual(reopened.session.getSnapshot().trip.stops,initialTrip.stops);
  await reopened.run(0);assert.equal(reopened.projections.length,0);reopened.session.dispose();
});
for(const boundary of ['owner','navigation','dates'] as const) test(`import retry late response cannot cross ${boundary} boundary`,async()=>{
 const initialTrip=await failedImportFixture(),h=await harness({initialTrip});
 const unit=h.session.getSnapshot().failedUnits[0]!;assert.equal(await h.session.retryNecessaryUnit(unit),true);await h.run(0);
 const work=h.projections[0]!;assert.ok(work);
 if(boundary==='owner')h.rotate('owner-b');
 if(boundary==='navigation')h.session.dispose();
 if(boundary==='dates'){
  const edited=await h.session.accept({kind:'dates',startDate:'2026-12-12',endDate:'2027-01-01'},h.session.getSnapshot().inputRevision);
  assert.equal(edited.ok,true,JSON.stringify(edited));
 }
 const writes=h.deviceWrites.length,before=h.session.getSnapshot().trip;
 work.result.resolve(response(work.request));await tick();
 assert.equal(h.deviceWrites.length,writes);assert.deepEqual(h.session.getSnapshot().trip,before);
 assert.equal(await h.session.retryNecessaryUnit(unit),false,'stale failure action is not current');h.session.dispose();
});

for(const outcome of ['insufficient','unavailable','network','incomplete','mismatch'] as const) test(`import explicit retry runs actual Builder worker: ${outcome}`,async t=>{
 const initialTrip=await failedImportFixture(),h=await harness({initialTrip});let calls=0;
 h.options.reconcile=mountedReconciliationWorker({fetch:t.mock.method(globalThis,'fetch',async(_url:any,init?:RequestInit)=>{
  calls++;if(outcome==='network')throw Error('synthetic network rejection');
  const {legs}=JSON.parse(String(init?.body)) as {legs:CanonicalEasyTTrip['legs']};
  assert.equal(legs.length,1);
  return Response.json({legs:legs.map(l=>({...l,...(outcome==='mismatch'?{toStopId:'wrong-occurrence'}:{}),mode:'unknown',durationMinutes:null,headlineMinutes:null,doorToDoorMinutes:null})),
   assessments:legs.map(l=>({legId:l.id,state:{retrieval:outcome==='incomplete'?'checking':outcome==='unavailable'?'unavailable':'completed',evidence:'insufficient',retryable:outcome==='unavailable'}}))});
 })});
 try{
  const unit=h.session.getSnapshot().failedUnits[0]!;assert.equal(await h.session.retryNecessaryUnit(unit),true);await h.run(0);await tick();
  assert.equal(calls,1);const state=h.session.getSnapshot();assert.equal(state.pendingUnits.length,0);
  assert.equal(state.failedUnits.length,outcome==='insufficient'?4:5);assert.deepEqual(state.trip.stops,initialTrip.stops);
  const leg=state.trip.legs.find(l=>l.id===unit.targetId)!;
  assert.notEqual(transportAssessmentState(state.trip,leg,transferAssessmentForLeg(state.transferAssessments,leg.id)),'pending','settled retry cannot show checking');
  assert.ok(state.trip.legs.every(l=>l.mode==='unknown'&&l.durationMinutes===null));
  await h.run(0);assert.equal(calls,1);
 }finally{h.session.dispose();}
});

test('rapid repeated import retry clicks before durability schedule at most one lookup',async()=>{
 const h=await harness({initialTrip:await failedImportFixture()}),unit=h.session.getSnapshot().failedUnits[0]!,gate=h.holdRecovery();
 const first=h.session.retryNecessaryUnit(unit),second=h.session.retryNecessaryUnit(unit);await tick();
 assert.equal(h.projections.length,0);gate.resolve();await Promise.all([first,second]);await h.run(0);
 assert.equal(h.projections.length,1);const work=h.projections[0]!;work.result.resolve(response(work.request));await tick();await h.run(0);
 assert.equal(h.projections.length,1);h.session.dispose();
});

class QuotaStorage extends MemoryStorage {
  full = true;
  override setItem(key: string, value: string) {
    if (this.full) throw new DOMException('Synthetic storage quota', 'QuotaExceededError');
    super.setItem(key, value);
  }
}

test('actual page quota retry clears stale failure and publishes the matching Undo frame once', async () => {
  const storage = new QuotaStorage(), h = await harness({ storage });
  const view = builderDispatch(h);
  assert.equal(await view.dispatch(budget), false); assert.notEqual(view.errors.at(-1), ''); assert.equal(view.changes.length, 0);
  storage.full = false; await view.retry();
  assert.equal(view.errors.at(-1), ''); assert.equal(view.applied.length, 1); assert.equal(view.changes.length, 1);
  h.session.dispose();
});

test('quota refusal retains an exact explicit change for manual retry without reporting a save', async () => {
  const storage = new QuotaStorage();
  const h = await harness({ storage, initialTrip: requireReadableTripDocument({ ...fixture(), ownerId: 'owner-a' }), owner: 'owner-a' });
  const before = h.session.getSnapshot();
  const result = await h.session.accept(budget, before.inputRevision);
  assert.equal(result.ok, false);
  assert.deepEqual(h.session.getSnapshot().trip, before.trip);
  assert.equal(h.session.getSnapshot().error?.retryableEdit, true);
  assert.match(h.session.getSnapshot().error!.message, /storage is full/i);
  assert.equal(h.writes.length, 0); assert.equal(storage.values.size, 0);
  assert.equal(await h.session.flush(), false);
  storage.full = false;
  assert.equal(Boolean(await h.session.retryRejectedEdit()), true);
  assert.equal(h.session.getSnapshot().trip.brief.budgetBand, 'high');
  assert.deepEqual(h.deviceWrites[1]!.trip, h.deviceWrites[0]!.trip);
  assert.deepEqual(h.deviceWrites[1]!.options.draft, h.deviceWrites[0]!.options.draft);
  assert.equal(h.session.getSnapshot().acceptedRevision, 1);
  assert.equal(h.session.getSnapshot().saveState, 'local');
  assert.equal(h.session.getSnapshot().error, null);
  assert.equal(Boolean(await h.session.retryRejectedEdit()), false);
  await h.run(450); assert.equal(h.writes.length, 1); await h.ack(0);
  assert.equal(h.session.getSnapshot().canonicalSaveState, 'cloud'); h.session.dispose();
});

test('repeated quota retries serialize and keep the change pending until a verified write', async () => {
  const storage = new QuotaStorage(), h = await harness({ storage });
  await h.session.accept(budget, h.session.getSnapshot().inputRevision);
  assert.equal(Boolean(await h.session.retryRejectedEdit()), false);
  assert.equal(h.session.getSnapshot().error?.retryableEdit, true);
  storage.full = false; const gate = h.holdRecovery(), count = h.deviceWrites.length;
  const first = h.session.retryRejectedEdit(), second = h.session.retryRejectedEdit(); await tick();
  assert.equal(h.deviceWrites.length, count + 1); assert.equal(Boolean(await second), false);
  gate.resolve(); assert.equal(Boolean(await first), true); assert.equal(h.session.getSnapshot().acceptedRevision, 1); h.session.dispose();
});

for (const change of ['owner', 'raw-input', 'new-command', 'dispose'] as const) test(`quota retry cannot replay after ${change}`, async () => {
  const storage = new QuotaStorage(), h = await harness({ storage });
  await h.session.accept(budget, h.session.getSnapshot().inputRevision);
  storage.full = false;
  if (change === 'owner') h.rotate('different-owner');
  if (change === 'raw-input') await h.session.updateDraft({ binding: { kind: 'origin' }, raw: 'newer intent' });
  if (change === 'new-command') await h.session.accept(origin, h.session.getSnapshot().inputRevision);
  if (change === 'dispose') h.session.dispose();
  const writes = h.deviceWrites.length, before = [...storage.values];
  assert.equal(Boolean(await h.session.retryRejectedEdit()), false);
  assert.equal(h.deviceWrites.length, writes); assert.deepEqual([...storage.values], before); h.session.dispose();
});

test('quota retry preserves a separately written recovery instead of selecting a winner', async () => {
  const storage = new QuotaStorage(), h = await harness({ storage });
  await h.session.accept(budget, h.session.getSnapshot().inputRevision); storage.full = false;
  const separate = { ...h.session.getSnapshot().trip, title: 'Other device edit' };
  assert.equal(saveTripRecoveryToStorage(storage, separate, { writeId: 'other-device-copy' }).stored, true);
  const before = [...storage.values];
  assert.equal(Boolean(await h.session.retryRejectedEdit()), false);
  assert.deepEqual([...storage.values], before); assert.equal(h.writes.length, 0);
  assert.equal(h.session.getSnapshot().error?.category, 'protected'); h.session.dispose();
});

test('account conflict after a quota retry retains the device change without another account write', async () => {
  const storage = new QuotaStorage();
  const h = await harness({ storage, initialTrip: requireReadableTripDocument({ ...fixture(), ownerId: 'owner-a' }), owner: 'owner-a' });
  await h.session.accept(budget, h.session.getSnapshot().inputRevision); storage.full = false;
  assert.equal(Boolean(await h.session.retryRejectedEdit()), true);
  const local = h.session.getSnapshot().trip; await h.run(450);
  h.writes[0]!.result.reject(new EasyTTripPersistenceError({ category: 'conflict', status: 409, operation: 'update', message: 'Account changed elsewhere' }));
  await tick();
  assert.equal(h.session.getSnapshot().error?.category, 'conflict');
  assert.deepEqual(h.recovery()?.trip, local);
  assert.equal(Boolean(await h.session.retryRejectedEdit()), false); assert.equal(await h.session.retrySave(), false);
  await h.run(450); assert.equal(h.writes.length, 1); assert.equal(await h.session.flush(), false); h.session.dispose();
});

for (const failure of ['security', 'readback', 'pointer', 'unknown'] as const) test(`${failure} refusal never becomes a retryable quota command`, async () => {
  const h = await harness();
  h.options.saveRecovery = async (trip, options) => ({ stored: false,
    handle: { ownerId: options.ownerId, tripId: trip.id, writeId: 'unconfirmed' }, blockedByExistingRecovery: false,
    writeAttempted: true, failureReason: 'device-unavailable', nativeFailure: failure === 'security' ? 'security' : failure === 'unknown' ? 'unknown' : 'quota',
    failureBoundary: failure === 'readback' ? 'recovery-readback' : 'recovery-write', ...(failure === 'pointer' ? { recoveryDurable: true, readbackConfirmed: true } : {}) });
  await h.session.accept(budget, h.session.getSnapshot().inputRevision);
  assert.notEqual(h.session.getSnapshot().error?.retryableEdit, true);
  assert.equal(Boolean(await h.session.retryRejectedEdit()), false); assert.equal(h.writes.length, 0); h.session.dispose();
});
