import assert from "node:assert/strict";

/** Reuse the real Viator service and shared SQL admission; all outbound responses are synthetic. */
export async function verifyMobileActivities({api,a,b,req,handle,pool,trip}) {
 const path=`/api/mobile/v1/trips/${trip.id}/activities`;
 const day=trip.planItems.find(row=>row.stopId===trip.stops[2].id);assert.ok(day);
 const target={expectedRevision:trip.updatedAt,dayId:day.id,stopId:day.stopId,date:day.date};
 const invoke=(session,body=target,expected=session?.owner,headers={})=>handle(api.mobileActivities,req(path,"POST",body,
  {...(session?{cookie:session.cookie}:{}),...(expected?{"x-morrovia-expected-owner":expected}:{}),...headers}),trip.id);
 const before=globalThis.fetch;
 let dispatched=0;
 globalThis.fetch=async (url,options)=>{
  dispatched++;
  const value=String(url);
  assert.equal(new Headers(options?.headers).get("exp-api-key"),"disposable-synthetic-key");
  if(value==="https://api.sandbox.viator.com/partner/destinations"){
   assert.equal(options.method,"GET");
   return Response.json({destinations:[
    {destinationId:2,name:"Asia",type:"REGION",parentDestinationId:0,lookupId:"2"},
    {destinationId:16,name:"Japan",type:"COUNTRY",parentDestinationId:2,lookupId:"2.16"},
    {destinationId:334,name:"Tokyo",type:"CITY",parentDestinationId:16,lookupId:"2.16.334",center:{longitude:139.6917,latitude:35.6895}},
    {destinationId:337,name:"Osaka",type:"CITY",parentDestinationId:16,lookupId:"2.16.337",center:{longitude:135.5023,latitude:34.6937}},
   ]});
  }
  assert.equal(value,"https://api.sandbox.viator.com/partner/products/search");
  assert.equal(options.method,"POST");
  const query=JSON.parse(options.body);
  assert.equal(query.filtering.destination,"334");
  assert.doesNotMatch(options.body,new RegExp(`${trip.id}|${day.id}|${day.date}|${a.owner}`));
  return Response.json({products:[{
   productCode:"DISPOSABLE-123",title:"Food and culture walk",description:"A guided walk.",destinations:[{ref:"334",primary:true}],
   images:[{isCover:true,variants:[{width:700,url:"https://media.tacdn.com/media/attractions-splice/disposable.jpg"}]}],
   reviews:{combinedAverageRating:4.8,totalReviews:43},duration:{fixedDurationInMinutes:150},pricing:{summary:{fromPrice:24},currency:"GBP"},
   productUrl:"https://www.viator.com/tours/Tokyo/disposable-should-not-reach-client",
  }]});
 };
 try {
  assert.equal((await invoke(null)).status,401);
  assert.equal((await invoke(b)).status,404);
  assert.equal((await invoke(a,target,b.owner)).status,403);
  assert.equal((await invoke(a,target,a.owner,{origin:"https://morrovia.com"})).status,403);
  assert.equal((await invoke(a,{...target,photo:"https://example.invalid"})).status,400);
  assert.equal((await invoke(a,{...target,stopId:trip.stops[0].id})).status,409);
  assert.equal((await invoke(a,{...target,date:trip.startDate})).status,409);
  assert.equal((await invoke(a,{...target,expectedRevision:"2027-01-01T00:00:00.000Z"})).status,409);
  assert.equal(dispatched,0,"unapproved scopes never contact the provider, even synthetically");
  const configuredOut=await invoke(a);assert.equal(configuredOut.status,503);
  assert.deepEqual(await configuredOut.json(),{tripId:trip.id,revision:trip.updatedAt,dayId:day.id,stopId:day.stopId,date:day.date,availability:"not-checked",activities:[],state:"unavailable",retryable:false});
  assert.equal(dispatched,0);
  process.env.VIATOR_API_ENV="sandbox";process.env.VIATOR_API_KEY_SANDBOX="disposable-synthetic-key";
  const response=await invoke(a);assert.equal(response.status,200);assert.equal(response.headers.get("Cache-Control"),"private, no-store");
  const {tripId,revision,dayId,stopId,date,availability,state,activities}=await response.json();
  assert.deepEqual({tripId,revision,dayId,stopId,date,availability,state},{tripId:trip.id,revision:trip.updatedAt,dayId:day.id,stopId:day.stopId,date:day.date,availability:"not-checked",state:"ready"});
  assert.equal(activities.length,1);
  const {checkedAt,selectionToken,...result}=activities[0];assert.ok(Number.isFinite(Date.parse(checkedAt)));
  assert.match(selectionToken,/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(result,{id:"DISPOSABLE-123",source:"viator",title:"Food and culture walk",searchArea:"Tokyo",description:"A guided walk.",image:"https://media.tacdn.com/media/attractions-splice/disposable.jpg",duration:{fixedMinutes:150},indicativePrice:{amount:24,currency:"GBP"},rating:4.8,reviewCount:43});
  assert.equal(dispatched,2);
  assert.equal((await invoke(a)).status,200);assert.equal(dispatched,2,"ordinary provider result cache is reused");
  const {rows:[budget]}=await pool.query("select cardinality(attempts) as count, leases from morrovia_viator_budget where scope = $1",["https://staging.morrovia.com|sandbox"]);
  assert.deepEqual(budget,{count:2,leases:{}});
  await pool.query("update morrovia_viator_budget set cooldown_until=clock_timestamp()+interval '30 seconds' where scope=$1",["https://staging.morrovia.com|sandbox"]);
  const osaka=trip.planItems.find(row=>row.stopId===trip.stops[1].id);assert.ok(osaka);
  const limited=await invoke(a,{...target,dayId:osaka.id,stopId:osaka.stopId,date:osaka.date});
  assert.equal(limited.status,429);assert.ok(+limited.headers.get("Retry-After")>0);
  const limitedData=await limited.json();assert.equal(limitedData.state,"unavailable");assert.equal(limitedData.retryable,true);
  assert.equal(dispatched,2,"real admission prevents uncached upstream work during cooldown");
 } finally {
  globalThis.fetch=before;
  delete process.env.VIATOR_API_ENV;delete process.env.VIATOR_API_KEY_SANDBOX;
 }
 console.log("PASS exact owned-day activity inventory with real Viator adapter and admission SQL, synthetic upstream only; no availability claim or write.");
}
