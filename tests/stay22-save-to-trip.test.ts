import assert from "node:assert/strict";
import test from "node:test";
import { canonicalRouteFixture } from "./fixtures/batch14-route-documents.ts";
import { prepareTripDocumentForWrite, requireReadableTripDocument } from "../lib/easyt/trip-document.ts";
import { manualStayVisitKey, accommodationProgress } from "../lib/easyt/accommodation.ts";
import { saveCuratedStayForVisit, curatedStaysForStop } from "../lib/easyt/curated-stays.ts";
import { removeShortlistedStay, shortlistedStays } from "../lib/easyt/trip-starter.ts";

const make = () => {
  const trip = canonicalRouteFixture();
  trip.stops[0] = {...trip.stops[0], name:"Lima", country:"Peru", canonicalPlaceId:"lima", nights:2};
  return trip;
};

test("save real property to the selected overnight stop, not a booking; survives canonical write and reload", () => {
  const trip = make();
  const stop = trip.stops[0];
  const visit = manualStayVisitKey(trip, stop.id)!;
  const [hotel] = curatedStaysForStop(stop);
  assert.match(hotel.url, /^https:\/\//);
  const save = (current = trip) => saveCuratedStayForVisit(current, stop.id, visit, hotel.id);
  const saved = save();
  assert.notEqual(saved, trip);
  const reopened = requireReadableTripDocument(JSON.parse(JSON.stringify(prepareTripDocumentForWrite(saved))));
  assert.deepEqual(shortlistedStays(reopened), [{stopId:stop.id,destinationKey:"canonical:lima",placeId:hotel.id,provider:"morrovia-curated",name:hotel.name}]);
  assert.equal(save(reopened), reopened);
  assert.equal(accommodationProgress(reopened).sortedCount, accommodationProgress(trip).sortedCount);
  assert.deepEqual(reopened.brief.bookings, trip.brief.bookings);
  assert.deepEqual(shortlistedStays(removeShortlistedStay(reopened, stop.id, hotel.id)), []);
});

test("reject stale dates, cross-trip writes, wrong visit, wrong destination and unknown property", () => {
  const trip = make();
  const stop = trip.stops[0];
  const visit = manualStayVisitKey(trip, stop.id)!;
  const [hotel] = curatedStaysForStop(stop);
  for (const changed of [
    {...trip, ownerId:"other-owner"}, {...trip,id:"other-trip"},
    {...trip,stops:[{...stop,arrivalDate:"2031-01-01"}, ...trip.stops.slice(1)]},
    {...trip,stops:[{...stop,nights:0}, ...trip.stops.slice(1)]},
  ]) assert.equal(saveCuratedStayForVisit(changed,stop.id,visit,hotel.id),changed);
  assert.equal(saveCuratedStayForVisit(trip,trip.stops[1].id,visit,hotel.id),trip);
  assert.equal(saveCuratedStayForVisit(trip,stop.id,visit,"foreign-property"),trip);
  assert.deepEqual(curatedStaysForStop({...stop,canonicalPlaceId:"another-lima"}), []);
});
