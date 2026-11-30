import assert from "node:assert/strict";
import test from "node:test";
import { activityIntentDigest, mintMobileActivitySelection, readMobileActivityAdd, verifyMobileActivitySelection } from "../lib/easyt/mobile/activity-selection.ts";

const target={expectedRevision:"2026-11-29T04:00:00.000Z",dayId:"day-3",stopId:"tokyo-occurrence-2",date:"2027-03-08"};
const scope={ownerId:"first-local-owner",tripId:"trip-123",...target};
const now=Date.parse("2026-11-29T04:00:01.000Z"),secret="synthetic random env fixture only, never a real credential";
const card={id:"123ABC",source:"viator" as const,title:"Food and culture walk",searchArea:"Tokyo",description:"A guided walk.",
 image:"https://media.tacdn.com/media/attractions-splice/a.jpg",duration:{fixedMinutes:150},indicativePrice:{amount:24,currency:"GBP"},
 checkedAt:"2026-11-29T04:00:00.000Z"};

test("signed activity snapshot uses the exact owner, trip, revision, day, stop and date",()=>{
 const token=mintMobileActivitySelection(secret,scope,"tokyo",card,now);
 assert.ok(token);
 const item=verifyMobileActivitySelection(secret,scope,token,now);
 assert.equal(item?.providerProductId,card.id);
 assert.equal(item?.destination.canonicalPlaceId,"tokyo");
 assert.equal(item?.description,card.description);
 assert.equal(item?.productUrl,undefined);
 for(const key of Object.keys(scope) as (keyof typeof scope)[]){
  assert.equal(verifyMobileActivitySelection(secret,{...scope,[key]:"changed"},token,now),null);
 }
 assert.equal(verifyMobileActivitySelection(secret,scope,token,now+600_000),null);
 assert.equal(verifyMobileActivitySelection("a different secret",scope,token,now),null);
 const [raw,mac]=token.split(".");
 assert.ok(raw&&mac);
 const encoded=Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(raw,"base64url").toString("utf8")),place:"paris"}),"utf8").toString("base64url");
 assert.equal(verifyMobileActivitySelection(secret,scope,`${encoded}.${mac}`,now),null);
});

test("provider add accepts only exact envelope and records a distinct command digest, even after token expiry",()=>{
 const token=mintMobileActivitySelection(secret,scope,"tokyo",card,now);assert.ok(token);
 const {dayId,...fields}=target;
 const body={...fields,operationId:"297145ab-ee22-4cd5-913f-e0e00476b8f8",selectionToken:token};
 const command=readMobileActivityAdd(body,dayId);assert.ok(command);
 assert.equal(readMobileActivityAdd({...body,title:"client supplied title"},dayId),null);
 assert.equal(readMobileActivityAdd({...body,dayId},dayId),null);
 assert.equal(readMobileActivityAdd({...body,selectionToken:token+"garbage"},dayId),null);
 assert.equal(readMobileActivityAdd(body,"../day"),null);
 assert.equal(activityIntentDigest(scope,command).length,64);
 assert.notEqual(activityIntentDigest(scope,command),activityIntentDigest(scope,{...command,operationId:"6b2210e4-3bdc-4671-b52f-db3c9e8e0208"}));
 assert.equal(activityIntentDigest(scope,command),activityIntentDigest(scope,command));
});
