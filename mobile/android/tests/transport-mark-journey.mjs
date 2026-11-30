// Run by the disposable owner journey. Uses the real auth/session, trip routes and PostgreSQL repository.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const FLAG="MORROVIA_ANDROID_TRANSPORT_MARK";
const STAGE="https://staging.morrovia.com";
const bookingRows=(trip)=>trip.brief.bookings??[];

export async function verifyTransportMark({api,a,b,req,handle,pool,trip}){
  assert.equal(process.env.NODE_ENV,"test");
  assert.match(pool?.options?.host??"",/^\/tmp\/morro-android-owner-[A-Za-z0-9]+\/socket$/,"transport fixture must use the dedicated disposable PostgreSQL socket");
  assert.equal(typeof api.markTransport,"function","load the production Transport mark route into the owner journey");
  assert.ok(a.owner!==b.owner,"two distinct disposable owners are required");
  const initialFlag=process.env[FLAG];
  const id="trip-"+randomUUID(), base="/api/easyt/trips/"+id, mobile="/api/mobile/v1/trips/"+id;
  const ownerHeaders=(user,expected=user?.owner)=>({
    ...(user?{cookie:user.cookie}:{}),...(expected?{"x-morrovia-expected-owner":expected}:{}),
  });
  const route=(fn,path,method,body,user=a,expected=user?.owner,headers={})=>
    handle(fn,req(path,method,body,{...ownerHeaders(user,expected),...headers}),id);
  const mark=(body,user=a,expected=user?.owner,headers={})=>route(api.markTransport,mobile+"/transport/mark","POST",body,user,expected,headers);
  const open=async()=>jsonTrip(await route(api.open,base,"GET",null),"reopen transport fixture");
  const update=async (document)=>jsonTrip(await route(api.update,base,"PUT",document),"save disposable transport setup");
  const original=async()=>jsonTrip(await handle(api.open,req("/api/easyt/trips/"+trip.id,"GET",null,ownerHeaders(a)),trip.id),"read untouched source trip");
  const projected=async()=>{
    const transport=await route(api.transport,mobile+"/transport","GET",null);
    const map=await route(api.routeMap,mobile+"/route-map","GET",null);
    for(const response of [transport,map]){
      assert.equal(response.status,200,"load owner Transport and Map");
      assert.equal(response.headers.get("cache-control"),"private, no-store");
    }
    const result=(await transport.json()).transport, overlay=(await map.json()).routeMap;
    assert.equal(result.tripId,id);assert.equal(overlay.tripId,id);
    assert.equal(overlay.revision,result.revision);
    assert.deepEqual(overlay.transport,result,"Map and Transport use the exact same eligibility and booking projection");
    return result;
  };
  const expectConflict=async (answer,reason)=>{
    assert.equal(answer.status,409,"conflict must fail closed");
    assert.equal(answer.headers.get("cache-control"),"private, no-store");
    assert.equal((await answer.json()).reason,reason);
  };
  const baseline=await original();
  try{
    const make=(canonicalPlaceId,name,nights,coordinates)=>({canonicalPlaceId,name,country:"Japan",nights,coordinates});
    const setup={id,startDate:"2027-03-03",endDate:"2027-03-09",travellers:2,stops:[
      make("tokyo","Tokyo",2,[139.6917,35.6895]),
      make("osaka","Osaka",2,[135.5023,34.6937]),
      make("tokyo","Tokyo",2,[139.6917,35.6895]),
    ]};
    const draft=await jsonTrip(await route(api.create,"/api/mobile/v1/trips/draft","POST",setup),"real guest draft");
    assert.equal(draft.ownerId,null);
    assert.equal(draft.stops.length,3);
    // A draft route need not choose any mode. Supply explicit synthetic train evidence
    // on the two existing canonical connections only, not a provider call or inferred new leg.
    const configured=draft.legs.filter(leg=>draft.stops.some((stop,i)=>stop.id===leg.fromStopId&&draft.stops[i+1]?.id===leg.toStopId));
    assert.equal(configured.length,2,"fixture requires two actual canonical connections before synthetic mode setup");
    for(const leg of configured){leg.mode="train";leg.provider="rail";leg.routeMetadata={};delete leg.segments;}
    draft.brief.bookings=[{id:"qa-unrelated-stay",type:"stay",title:"Unrelated stay",date:"2027-03-03",confirmation:"qa keep",url:null}];
    draft.brief.dayNotes={1:["Unrelated note"]};
    let current=await jsonTrip(await route(api.promote,base+"/promote","POST",draft),"promote only the alternate disposable trip",[201]);
    assert.equal(current.id,id);assert.equal(current.ownerId,a.owner);
    assert.equal(new Set(current.stops.map(stop=>stop.id)).size,3);
    assert.equal(current.stops[0].name,current.stops[2].name);

    delete process.env[FLAG];
    let read=await projected();
    assert.equal(read.revision,current.updatedAt);
    assert.deepEqual(read.legs.map(row=>[row.from.id,row.to.id]),[
      [current.stops[0].id,current.stops[1].id],
      [current.stops[1].id,current.stops[2].id],
    ]);
    assert.deepEqual(read.legs.map(row=>row.mode),["train","train"],"fixture setup routes should remain trains after canonical persistence");
    assert.ok(read.legs.every(row=>!Object.hasOwn(row,"canMark")),"flag off in both read projections");
    const first=read.legs[0], second=read.legs[1];
    const input=(row,revision=current.updatedAt)=>({operationId:randomUUID(),expectedRevision:revision,
      legId:row.id,mode:row.mode,fromEndpointId:row.from.id,toEndpointId:row.to.id,departureDate:row.date});
    assert.equal(first.date,current.stops[0].departureDate);
    assert.equal(second.date,current.stops[1].departureDate);
    assert.match(first.date,/^\d{4}-\d{2}-\d{2}$/);
    assert.equal((await mark(input(first))).status,404,"write endpoint disabled by default");
    assert.deepEqual(await open(),current,"disabled endpoint does not change the revision");

    process.env[FLAG]="1";
    assert.equal((await handle(api.markTransport,new Request("https://morrovia.com"+mobile+"/transport/mark",{
      method:"POST",headers:{...ownerHeaders(a),origin:STAGE,"content-type":"application/json"},body:JSON.stringify(input(first)),
    }),id)).status,404,"staging intent is not accepted on the production request host");
    assert.equal((await mark(input(first),a,a.owner,{origin:"https://example.invalid"})).status,403,"wrong Origin rejected on exact staging host");
    assert.equal((await mark(input(first),null,null)).status,401,"anonymous account refused");
    assert.equal((await mark(input(first),a,null)).status,403,"expected owner header mandatory");
    assert.equal((await mark(input(first),b,a.owner)).status,403,"wrong expected owner refused");
    assert.equal((await mark(input(first),b,b.owner)).status,404,"other verified owner cannot see or mark this trip");
    assert.equal((await route(api.transport,mobile+"/transport","GET",null,b,b.owner)).status,404);
    assert.equal((await route(api.routeMap,mobile+"/route-map","GET",null,b,b.owner)).status,404);
    read=await projected();
    assert.deepEqual(read.legs.map(row=>row.canMark),[true,true],"flag on for only exact eligible saved rail occurrences");

    const ambiguous={id:"qa-ambiguous-ticket",type:"transport",title:"Unassigned imported rail ticket",
      date:null,confirmation:"QA-KEEP-AMBIGUOUS",url:null,notes:["Preserve as originally saved"]};
    current=await update({...current,brief:{...current.brief,bookings:[...bookingRows(current),ambiguous]}});
    read=await projected();assert.ok(read.legs.every(row=>!Object.hasOwn(row,"canMark")),"unassigned import suppresses both tempting marks");
    await expectConflict(await mark(input(first)),"existing-booking-conflict");
    assert.deepEqual(bookingRows(await open()),bookingRows(current),"ambiguous record survives refused mark");

    const imported={id:"qa-confirmed-imported-ticket",type:"transport",title:"Confirmed imported outbound rail ticket",
      date:second.date,confirmation:"QA-KEEP-IMPORTED",url:"https://example.invalid/unused-ticket",
      notes:["An imported booking may not be replaced"],location:"Boarding entrance"};
    current=await update({...current,legs:current.legs.map(leg=>leg.id===second.id?
      {...leg,routeMetadata:{...leg.routeMetadata,importedBookingId:imported.id}}:leg),
      brief:{...current.brief,capturedIntent:{originalBrief:"Disposable spreadsheet import fixture",parserVersion:"spreadsheet-v1",
       regions:[],routeHints:[],mentions:[]},
       bookings:[...bookingRows(current).filter(row=>row.id!==ambiguous.id),imported]}});
    assert.equal(current.brief.capturedIntent?.parserVersion,"spreadsheet-v1");
    assert.equal(current.legs.find(leg=>leg.id===second.id)?.routeMetadata.importedBookingId,imported.id);
    read=await projected();
    assert.equal(read.legs[0].canMark,true);
    assert.equal(read.legs[1].bookingState,"booked","confirmed fixture remains authoritative");
    assert.equal(read.legs[1].canMark,undefined,"exact confirmed leg cannot be marked again");
    await expectConflict(await mark(input(second)),"existing-booking-conflict");
    assert.deepEqual(bookingRows(await open()),bookingRows(current),"confirmed import survives refused mark");

    const command=input(first);
    await expectConflict(await mark({...command,operationId:randomUUID(),departureDate:second.date}),"leg-changed");
    await expectConflict(await mark({...command,operationId:randomUUID(),fromEndpointId:current.stops[2].id}),"leg-changed");
    await expectConflict(await mark({...command,operationId:randomUUID(),expectedRevision:"2000-01-01T00:00:00.000Z"}),"revision-changed");
    assert.deepEqual(await open(),current,"wrong date, occurrence and revision leave all saved data unchanged");

    // Simulate losing the initial acknowledgement before the caller sees any response body.
    // The existing NativeOwnerJourney loopback separately covers a dropped socket reply.
    const before=await normalizedSnapshot(pool,id);
    const lost=await mark(command);
    assert.equal(lost.status,201,"the first write must actually commit");
    assert.equal(lost.headers.get("cache-control"),"private, no-store");
    await lost.body?.cancel();
    const reopened=await open(),bookingId="transport-"+first.id;
    assert.ok(Date.parse(reopened.updatedAt)>Date.parse(current.updatedAt));
    const saved=bookingRows(reopened).find(row=>row.id===bookingId);
    assert.ok(saved);
    assert.equal(saved.travellerMarkedBooked,true);
    assert.equal(saved.mobileTransportDepartureDate,command.departureDate);
    assert.equal(saved.mobileTransportMarkOperationId,command.operationId);
    assert.equal(saved.confirmation,null);assert.equal(saved.date,null);assert.equal(saved.url,null);
    assert.deepEqual(saved.transportLegBinding,{
      version:1,legId:first.id,mode:first.mode,fromEndpointId:first.from.id,toEndpointId:first.to.id,
      fromLabel:first.from.name,toLabel:first.to.name,
    });
    const {updatedAt:newRev,brief:newBrief,...newRoute}=reopened;
    const {updatedAt:oldRev,brief:oldBrief,...oldRoute}=current;
    const {bookings:newBookings,...restNew}=newBrief,{bookings:oldBookings,...restOld}=oldBrief;
    assert.deepEqual(newRoute,oldRoute,"saved stops, dates, route evidence and plan items must not change");
    assert.deepEqual(restNew,restOld,"unrelated brief data must not change");
    assert.deepEqual(newBookings.filter(row=>row.id!==bookingId),oldBookings,"confirmed import and unrelated stay remain byte-equivalent");
    assert.deepEqual(await normalizedSnapshot(pool,id),before,"read/write types other than brief and revision stay untouched");

    const retried=await mark(command);
    assert.equal(retried.status,200,"exact replay returns an acknowledgement of the existing mark");
    const ack=await retried.json();
    assert.equal(ack.outcome,"already-saved");assert.equal(ack.operationId,command.operationId);
    assert.equal(ack.bookingId,bookingId);assert.equal(ack.trip.updatedAt,newRev);
    assert.deepEqual(bookingRows(ack.trip),newBookings);
    assert.equal(bookingRows(ack.trip).filter(row=>row.id===bookingId).length,1);
    await expectConflict(await mark({...command,departureDate:second.date}),"operation-conflict");
    await expectConflict(await mark({...command,operationId:randomUUID()}),"revision-changed");
    await expectConflict(await mark({...command,operationId:randomUUID(),expectedRevision:newRev}),"existing-booking-conflict");
    const record=await pool.query(
      "select operation_id,booking_id,intent_digest,effect_digest,applied_revision from morrovia_mobile_transport_receipts where owner_id=$1 and trip_id=$2",
      [a.owner,id],
    );
    assert.equal(record.rowCount,1,"a discarded response, exact replay and conflicts create only one private receipt");
    assert.equal(record.rows[0].operation_id,command.operationId);assert.equal(record.rows[0].booking_id,bookingId);
    assert.match(record.rows[0].intent_digest,/^[a-f0-9]{64}$/);assert.match(record.rows[0].effect_digest,/^[a-f0-9]{64}$/);
    assert.equal(new Date(record.rows[0].applied_revision).toISOString(),new Date(newRev).toISOString());
    read=await projected();
    assert.equal(read.revision,newRev);
    assert.deepEqual(read.legs.map(row=>[row.bookingState,row.canMark]),[["marked-by-you",undefined],["booked",undefined]]);
    assert.equal((await open()).updatedAt,newRev,"exact retry does not rewrite the saved trip");
    assert.doesNotMatch(JSON.stringify(read),/QA-KEEP-IMPORTED|unused-ticket|mobileTransportMarkOperationId|mobileTransportDepartureDate/);

    const legacy=structuredClone(reopened);
    legacy.title="Disposable title from a client unaware of native mark provenance";
    for(const row of bookingRows(legacy)){delete row.mobileTransportMarkOperationId;delete row.mobileTransportDepartureDate;}
    current=await update(legacy);
    assert.equal(current.title,legacy.title);
    assert.deepEqual(bookingRows(current),newBookings,"a normal owner title update from an older client preserves both private mark fields and other bookings");
    const legacyAck=await mark(command);
    assert.equal(legacyAck.status,200);
    const survived=await legacyAck.json();
    assert.equal(survived.outcome,"already-saved");assert.equal(survived.operationId,command.operationId);
    assert.equal(survived.trip.updatedAt,current.updatedAt,"replay acknowledges the surviving exact mark without rolling back a later title revision");
    assert.deepEqual(await open(),current);

    // Move the Osaka boundary one day later, keeping a coherent two-stop schedule
    // and the same occurrence IDs. The previous mark stays visible for review,
    // never treated as a booking for the new date.
    const unchangedSchedule=structuredClone(current), shifted=structuredClone(current);
    const shiftedDate=new Date(Date.parse(command.departureDate+"T00:00:00Z")+86_400_000).toISOString().slice(0,10);
    const [departing,arriving]=shifted.stops;
    assert.equal(departing.departureDate,command.departureDate);
    assert.equal(arriving.arrivalDate,command.departureDate);
    departing.departureDate=shiftedDate;departing.nights++;
    arriving.arrivalDate=shiftedDate;arriving.nights--;
    const replanned=shifted.planItems.find(row=>row.stopId===arriving.id&&row.date===command.departureDate);
    assert.ok(replanned,"the old arrival day exists");
    Object.assign(replanned,{stopId:departing.id,latitude:departing.latitude,longitude:departing.longitude,type:"open",title:"Extra day in Tokyo"});
    current=await update(shifted);
    read=await projected();
    assert.equal(read.legs[0].date,shiftedDate);
    assert.equal(read.legs[0].bookingState,"route-changed");
    assert.equal(read.legs[0].canMark,undefined);
    assert.deepEqual(bookingRows(current),newBookings,"date change keeps the recorded booking and its original departure evidence");
    await expectConflict(await mark(command),"leg-changed");
    current=await update({...unchangedSchedule,updatedAt:current.updatedAt});
    assert.deepEqual(bookingRows(current),newBookings);

    // A later explicit edit, standing in for the existing owner web flow, may remove the mark.
    // An old receipt must not restore it or recreate any new state on replay.
    current=await update({...current,brief:{...current.brief,bookings:bookingRows(current).filter(row=>row.id!==bookingId)}});
    await expectConflict(await mark(command),"superseded");
    assert.deepEqual(bookingRows(await open()),bookingRows(current));
    assert.deepEqual(await original(),baseline,"the original owner journey Japan trip was never changed");
    console.log("PASS mobile Transport mark: staging/flag/owner and exact rail occurrence; Map/Transport agree; protected imports; unobserved write + exact read-only replay; receipt, stale/superseded conflicts and unrelated data preserved.");
  }finally{
    if(initialFlag===undefined)delete process.env[FLAG];else process.env[FLAG]=initialFlag;
    // The freshly generated trip ID is ours only; the dedicated socket assertion above excludes hosted/shared databases.
    await pool.query("delete from easyt_trips where id=$1 and owner_id=$2",[id,a.owner]);
  }
}

async function jsonTrip(response,label,statuses=[200]){
  assert.ok(statuses.includes(response.status),label+": status "+response.status);
  const data=await response.json();
  assert.ok(data.trip,label+": missing canonical trip");
  return data.trip;
}

async function normalizedSnapshot(pool,id){
  return Promise.all(["easyt_stops","easyt_legs","easyt_plan_items","easyt_recommendations"].map(async table=>
    (await pool.query(`select to_jsonb(row_data) as value from ${table} row_data where trip_id=$1 order by id`,[id])).rows));
}
