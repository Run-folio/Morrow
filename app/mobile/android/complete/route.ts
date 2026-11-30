// Fallback if HTTPS verification did not open the installed application. Never parse/echo any grant.
import {exactStagingRequest} from "@/lib/easyt/mobile/android-auth-policy";
import {panel,unavailable} from "@/lib/easyt/mobile/android-browser-response";
export const dynamic="force-dynamic";
export function GET(r:Request){
 if(!exactStagingRequest(r))return unavailable();
 return panel("Open Morrovia","<p>The app didn’t open this sign-in link. Return to the Android app and restart sign-in. Nothing has been saved to your account.</p>");
}
