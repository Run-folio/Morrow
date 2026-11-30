package com.morrovia.android;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
final class ApiContract {
 private static final String PLAN_ID="[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
 static String placeSearch(String q){
  if(q==null||q.isBlank()||q.length()>120)throw new IllegalArgumentException("Invalid place search");
  return "/api/journey-geocode?place="+URLEncoder.encode(q.trim(),StandardCharsets.UTF_8)+"&candidates=1&mode=autocomplete";
 }
 static String tripDraft(){return "/api/mobile/v1/trips/draft";}
 static String trips(){return "/api/easyt/trips";}
 static String trip(String tripId){
  return trips()+"/"+validateTripId(tripId);
 }
 private static String validateTripId(String tripId){
  if(tripId==null||!tripId.matches("[A-Za-z0-9_-]{1,100}"))throw new IllegalArgumentException("Invalid trip ID");
  return tripId;
 }
 static String tripOverview(String tripId){
  return "/api/mobile/v1/trips/"+validateTripId(tripId)+"/overview";
 }
 static String tripTransport(String tripId){
  return "/api/mobile/v1/trips/"+validateTripId(tripId)+"/transport";
 }
 static String markTransport(String tripId){return tripTransport(tripId)+"/mark";}
 static String tripRouteMap(String tripId){
  return "/api/mobile/v1/trips/"+validateTripId(tripId)+"/route-map";
 }
 static String tripStays(String tripId){return "/api/mobile/v1/trips/"+validateTripId(tripId)+"/stays";}
 static String stayChoices(String tripId){return tripStays(tripId)+"/candidates";}
 static String planStay(String tripId){return tripStays(tripId)+"/plan";}
 static String personalPlans(String tripId){return "/api/mobile/v1/trips/"+validateTripId(tripId)+"/personal-plans";}
 static boolean isPlanId(String id){return id!=null&&id.matches(PLAN_ID);}
 static String personalPlan(String tripId,String planId){
  if(!isPlanId(planId))throw new IllegalArgumentException("Invalid personal plan ID");
  return personalPlans(tripId)+"/"+planId;
 }
 static String promote(String tripId){return trip(tripId)+"/promote";}
 static String activityInventory(String tripId){return "/api/mobile/v1/trips/"+validateTripId(tripId)+"/activities";}
 static String addActivity(String tripId,String dayId){
  if(dayId==null||!dayId.matches("[A-Za-z0-9][A-Za-z0-9_.:-]{0,239}"))throw new IllegalArgumentException("Invalid saved day ID");
  return "/api/mobile/v1/trips/"+validateTripId(tripId)+"/days/"+dayId+"/activities";
 }
 static boolean usesExpectedOwner(String method,String path){
  if("PATCH".equals(method)&&path.matches("/api/mobile/v1/trips/[A-Za-z0-9_-]{1,100}/personal-plans/"+PLAN_ID))return true;
  if("POST".equals(method)&&path.matches("/api/mobile/v1/trips/[A-Za-z0-9_-]{1,100}/personal-plans"))return true;
  if("POST".equals(method)&&path.matches("/api/mobile/v1/trips/[A-Za-z0-9_-]{1,100}/(?:days/[A-Za-z0-9][A-Za-z0-9_.:-]{0,239}/)?activities"))return true;
  if("POST".equals(method)&&path.matches("/api/mobile/v1/trips/[A-Za-z0-9_-]{1,100}/stays/(?:candidates|plan)"))return true;
  if("POST".equals(method)&&path.matches("/api/mobile/v1/trips/[A-Za-z0-9_-]{1,100}/transport/mark"))return true;
  if("GET".equals(method)&&path.matches("/api/mobile/v1/trips/[A-Za-z0-9_-]{1,100}/(?:transport|overview|route-map|stays)"))return true;
  if(!path.startsWith(trips()+"/"))return false;
  return "PUT".equals(method)||"POST".equals(method)&&path.endsWith("/promote");
 }
}
