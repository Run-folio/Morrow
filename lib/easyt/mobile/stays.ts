import { savedGoogleStayReferencesForStop } from "../accommodation.ts";
import { stableStopDateRange } from "../trip-facts.ts";
import type { EasyTTrip, TripBooking } from "../trip.ts";

const literal = (s:unknown,max:number) => typeof s==="string"&&s.trim()&&s.length<=max&&!/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(s)?s.trim():null;
const nightsBetween = (checkIn:string,checkOut:string)=>(Date.parse(checkOut+"T00:00:00Z")-Date.parse(checkIn+"T00:00:00Z"))/86_400_000;

/** A read model of exact saved selections, not a room, quote, property search or provider verification. */
export function projectMobileStays(trip:EasyTTrip) {
  const allStays=(trip.brief.bookings??[]).filter(booking=>booking.type==="stay");
  if(trip.stops.length>500||allStays.length>1000)throw new RangeError("Unexpected stay snapshot size");
  const matchedIds=new Set<TripBooking>();
  const byId=new Map<string,TripBooking[]>();
  for(const saved of allStays)byId.set(saved.id,[...(byId.get(saved.id)??[]),saved]);
  const stopIDs=new Set<string>();
  const available=[...trip.stops].sort((a,b)=>a.order-b.order).flatMap(stop=>{
    if(literal(stop.id,190)!==stop.id||stopIDs.has(stop.id))throw new RangeError("Invalid saved stop identity");
    stopIDs.add(stop.id);
    if(stop.nights===0)return [];
    const nights=typeof stop.nights==="number"&&Number.isInteger(stop.nights)&&stop.nights>0&&stop.nights<=3660?stop.nights:null;
    const booking=byId.get(`stay-${stop.id}`)??[];
    const proposed=stableStopDateRange(stop,trip);
    if(nights===null&&!proposed&&!booking.length)return [];
    const rangeLength=proposed?nightsBetween(proposed.checkIn,proposed.checkOut):null;
    const dates=rangeLength&&rangeLength<=3660&&(nights===null||rangeLength===nights)?proposed:null;
    return [{stop,nights,booking,dates}];
  });
  const overlap=new Set<string>();
  for(const [index,left] of available.entries())if(left.dates){
    for(let other=index+1;other<available.length;other++){
      const right=available[other]!;
      if(right.dates&&right.dates.checkIn<left.dates.checkOut){
        overlap.add(left.stop.id);overlap.add(right.stop.id);
      }
    }
  }
  const stops=available.map(({stop,nights,booking,dates},index)=>{
    const usable=overlap.has(stop.id)?null:dates;
    const exact=booking.length===1?booking[0]:null;
    const savedName=literal(exact?.title,180);
    const stay=exact&&savedName?{
      name:savedName,
      location:literal(exact.location,240),
      recordedBookingDetails:Boolean(typeof exact.confirmation==="string"&&exact.confirmation.trim()),
      dateNeedsReview:!usable||exact.date!==usable.checkIn||Boolean(exact.endDate&&exact.endDate!==usable.checkOut),
    }:null;
    if(stay&&exact)matchedIds.add(exact);
    const name=literal(stop.name,180);
    if(!name)throw new RangeError("Invalid saved stop label");
    return { id:stop.id,name,order:index+1,nights,checkIn:usable?.checkIn??null,checkOut:usable?.checkOut??null,stay,
      needsReview:nights===null||!usable||Boolean(booking.length&&!stay)||Boolean(stay?.dateNeedsReview),
      savedReferenceCount:Math.min(500,new Set(savedGoogleStayReferencesForStop(trip,stop.id).map(idea=>idea.id)).size), };
  });
  return { tripId:trip.id,revision:trip.updatedAt,stops,unmatchedStayCount:allStays.length-matchedIds.size };
}
