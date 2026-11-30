package com.morrovia.android;

/** Installed package identity comes from Android, not an intent or preference. */
final class ConnectedBuild {
 private ConnectedBuild(){}
 static boolean allowed(String applicationId){return "com.morrovia.android".equals(applicationId);}
}
