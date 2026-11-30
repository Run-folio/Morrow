import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

/** Exercise only production handlers against the two disposable accounts. */
export async function verifyPersonalPlanRoute({ api, a, b, req, handle, open, update, pool, id, trip }) {
 const path=`/api/mobile/v1/trips/${id}/personal-plans`;
 const sameCity=trip.stops.filter(stop=>stop.name==="Tokyo");
 assert.equal(sameCity.length,2);
 assert.notEqual(sameCity[0].id,sameCity[1].id);
 const day=trip.planItems.find(row=>row.stopId===sameCity[1].id);
 assert.ok(day,"a real day on the repeat occurrence");
 const request={id:randomUUID(),expectedRevision:trip.updatedAt,dayId:day.id,stopId:day.stopId,date:day.date,title:"Coffee near the old station",startsAt:"16:00",location:"Station north entrance",notes:"Ask for outdoor seating."};
 const send=(session,body=request,expectedOwner=session?.owner,extra={})=>handle(api.personalPlan,req(path,"POST",body,{...(session?{cookie:session.cookie}:{}),...(expectedOwner?{"x-morrovia-expected-owner":expectedOwner}:{}),...extra}),id);
 assert.equal((await send(null)).status,401);
 assert.equal((await send(b,request,a.owner)).status,403);
 assert.equal((await send(b)).status,404);
 assert.equal((await send(a,request,a.owner,{"origin":"https://morrovia.com"})).status,403);
 assert.equal((await handle(api.personalPlan,new Request("https://morrovia.com"+path,{method:"POST",headers:{cookie:a.cookie,origin:"https://morrovia.com","content-type":"application/json","x-morrovia-expected-owner":a.owner},body:JSON.stringify(request)}),id)).status,404);
 assert.equal((await send(a,{...request,startsAt:"24:00"})).status,400);
 assert.equal((await send(a,{...request,notes:"x".repeat(9000)})).status,413);
 assert.equal((await send(a,{...request,stopId:sameCity[0].id})).status,409,"same name is not the same stop occurrence");
 assert.equal((await send(a,{...request,date:trip.startDate})).status,409,"wrong dated calendar slot");
 assert.equal((await (await open(a)).json()).trip.updatedAt,trip.updatedAt,"rejected requests do not advance the revision");

 const races=await Promise.all([send(a),send(a)]);
 assert.deepEqual(races.map(r=>r.status).sort(),[200,201],"parallel identical commands create only once");
 const receipts=await Promise.all(races.map(r=>r.json()));
 const {expectedRevision,...desired}=request;
 for(const receipt of receipts){
  assert.deepEqual(receipt.plan,desired);
  assert.equal(receipt.trip.ownerId,a.owner);
  assert.equal(receipt.trip.brief.personalPlans.filter(p=>p.id===request.id).length,1);
  assert.ok(+new Date(receipt.trip.updatedAt)>+new Date(expectedRevision));
 }
 assert.deepEqual(receipts.map(x=>x.outcome).sort(),["already-saved","created"]);
 const newer=(await (await open(a)).json()).trip;
 assert.equal(newer.brief.personalPlans.length,1);
 assert.equal((await send(a,{...request,notes:"This is a different command"})).status,409,"same key cannot change content");
 assert.equal((await send(a,{...request,id:randomUUID(),title:"A stale new command"})).status,409,"new stale command must not rebase");
 assert.equal((await (await open(a)).json()).trip.updatedAt,newer.updatedAt);

 // Normal older or newer web clients must not accidentally mutate or drop these records.
 const regular=await update(a,{...newer,title:"Retitled after the timed plan"});assert.equal(regular.status,200);
 const afterRegular=(await regular.json()).trip;
 assert.deepEqual(afterRegular.brief.personalPlans,[desired]);
 const {personalPlans:_missing,...incompleteBrief}=afterRegular.brief;
 const omit=await update(a,{...afterRegular,title:"Old web client retitle",brief:incompleteBrief});
 assert.ok([200,409].includes(omit.status),`older client completion must preserve or positively conflict: ${omit.status}`);
 const afterOmit=(await (await open(a)).json()).trip;
 assert.deepEqual(afterOmit.brief.personalPlans,[desired]);
 const tamper=await update(a,{...afterOmit,brief:{...afterOmit.brief,personalPlans:[{...desired,title:"Replaced without command"}]}});
 assert.ok([200,400,409].includes(tamper.status));
 const final=(await (await open(a)).json()).trip;
 assert.deepEqual(final.brief.personalPlans,[desired]);
 const replay=await send(a);assert.equal(replay.status,200);
 const ack=await replay.json();
 assert.equal(ack.outcome,"already-saved");
 assert.equal(ack.trip.updatedAt,final.updatedAt,"replay must not advance revision");
 assert.deepEqual(ack.plan,desired);

 const aNew={...request,id:randomUUID(),expectedRevision:final.updatedAt,title:"First independent addition",startsAt:"16:30"};
 const bNew={...aNew,id:randomUUID(),title:"Second independent addition",startsAt:"17:30"};
 const independent=await Promise.all([send(a,aNew),send(a,bNew)]);
 assert.deepEqual(independent.map(r=>r.status).sort(),[201,409],"one compare-and-set writer wins; the other must review");
 const latest=(await (await open(a)).json()).trip;
 assert.equal(latest.brief.personalPlans.length,2);
 assert.ok(latest.brief.personalPlans.some(p=>p.id===request.id));
 const {id:planId,...fields}=desired;
 const patchPath=path+"/"+planId;
 const edit={...fields,operationId:randomUUID(),expectedRevision:latest.updatedAt,title:"Evening coffee together",startsAt:"18:45",location:"West station exit",notes:"Bring the small umbrella"};
 const patch=(session,body=edit,expectedOwner=session?.owner,extra={})=>handle(api.editPersonalPlan,req(patchPath,"PATCH",body,{...(session?{cookie:session.cookie}:{}),...(expectedOwner?{"x-morrovia-expected-owner":expectedOwner}:{}),...extra}),id,planId);
 assert.equal((await patch(null)).status,401);
 assert.equal((await patch(b,edit,a.owner)).status,403);
 assert.equal((await patch(b)).status,404);
 assert.equal((await patch(a,edit,a.owner,{"origin":"https://morrovia.com"})).status,403);
 assert.equal((await patch(a,{...edit,stopId:sameCity[0].id})).status,409,"edits cannot attach to the same-name different stop");
 assert.equal((await patch(a,{...edit,expectedRevision:trip.updatedAt})).status,409);
 const edits=await Promise.all([patch(a),patch(a)]);
 assert.deepEqual(edits.map(r=>r.status),[200,200],"one edit, one exact replay");
 const editReceipts=await Promise.all(edits.map(r=>r.json()));
 assert.deepEqual(editReceipts.map(r=>r.outcome).sort(),["already-saved","updated"]);
 const {operationId:_op,expectedRevision:_base,...changedFields}=edit;
 const expectedEdited={id:planId,...changedFields};
 for(const result of editReceipts){
  assert.deepEqual(result.plan,expectedEdited);
  assert.equal(result.operationId,edit.operationId);
  assert.equal(result.trip.ownerId,a.owner);
  assert.equal(result.trip.brief.personalPlans.filter(p=>p.id===planId).length,1);
  assert.ok(+new Date(result.trip.updatedAt)>+new Date(edit.expectedRevision));
 }
 const updated=(await (await open(a)).json()).trip;
 assert.deepEqual(updated.brief.personalPlans.find(p=>p.id===planId),expectedEdited);
 for(const r of editReceipts)assert.equal(r.trip.updatedAt,updated.updatedAt,"identical edit cannot write a second revision");
 assert.equal((await patch(a,{...edit,expectedRevision:updated.updatedAt,notes:"Reused key"})).status,409);
 assert.equal((await patch(a,{...edit,operationId:randomUUID(),title:"Fresh key, stale base"})).status,409);
 // Editing a plan must not change its original creation command identity.
 assert.equal((await send(a)).status,409,"old original fields are no longer the saved result");
 assert.equal((await send(a,{...request,...changedFields})).status,409,"different create intent cannot be mistaken for current edited fields");
 const independentTitle=await update(a,{...updated,title:"Generic title save after edit"});
 assert.equal(independentTitle.status,200);
 const titleTrip=(await independentTitle.json()).trip;
 assert.deepEqual(titleTrip.brief.personalPlans.find(p=>p.id===planId),expectedEdited);
 const exactAfterTitle=await patch(a);
 assert.equal(exactAfterTitle.status,200);
 assert.equal((await exactAfterTitle.json()).outcome,"already-saved");
 const later={...edit,operationId:randomUUID(),expectedRevision:titleTrip.updatedAt,title:"A later intentional change"};
 const laterAck=await patch(a,later);assert.equal(laterAck.status,200);assert.equal((await laterAck.json()).outcome,"updated");
 assert.equal((await patch(a)).status,409,"an older exact edit must not claim a now-superseded state or write again");
 const storedReceipts=(await pool.query(
  "select command_kind, operation_id, plan_id, intent_digest from morrovia_personal_plan_receipts where owner_id=$1 and trip_id=$2 and plan_id=$3",
  [a.owner,id,planId])).rows;
 assert.deepEqual(storedReceipts.map(r=>r.command_kind).sort(),["creation","edit","edit"]);
 assert.deepEqual(storedReceipts.map(r=>r.operation_id).sort(),[planId,edit.operationId,later.operationId].sort());
 assert.ok(storedReceipts.every(r=>/^[a-f0-9]{64}$/.test(r.intent_digest)));
 const columns=(await pool.query("select column_name from information_schema.columns where table_name='morrovia_personal_plan_receipts'")).rows;
 assert.deepEqual(columns.map(r=>r.column_name).sort(),["applied_revision","command_kind","intent_digest","operation_id","owner_id","plan_id","trip_id"],
  "server receipts must not contain old personal title, location or notes");
 const laterTrip=(await (await open(a)).json()).trip;
 assert.equal(laterTrip.brief.personalPlans.find(p=>p.id===planId).title,later.title);

 const moveCalendar=await update(a,{...laterTrip,planItems:laterTrip.planItems.filter(row=>row.id!==day.id)});
 assert.equal(moveCalendar.status,200,"an ordinary itinerary/calendar update remains possible");
 const afterRemoval=(await (await open(a)).json()).trip;
 assert.equal(afterRemoval.brief.personalPlans.length,2,"plans are retained when the original day is gone");
 assert.equal((await patch(a,later)).status,409,"latest edited plan is held and not silently attached to a different day");
 assert.equal((await send(a)).status,409,"old create cannot say the held plan is now on the original date");
 console.log("PASS timed plans on disposable PostgreSQL: strict stage/owner/occurrence/revision, concurrent exact replay, no overwritten or lost fields, normal and old web-save retention, exact edit replay, supersession and immutable original creation identity.");
}
