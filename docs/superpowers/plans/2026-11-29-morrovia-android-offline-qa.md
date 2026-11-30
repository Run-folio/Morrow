# Morrovia native Android offline QA implementation plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development; do not install or distribute any package in this work.

**Goal:** Make a locally verifiable side-by-side package for first-run visual checks without touching an existing Morrovia app or any web service.

**Architecture:** Build the same compiled Android Java, drawables and assets under a standalone launcher-only, no-permission manifest. The exact connected package name is the native gate for account/owner clients and network-backed actions; local onboarding and Search controls are unchanged apart from the explicit offline limit. The test signer/artifact is temporary, distinct from the staging signing/App Link gate, and its bytes are never delivered.

**Tech Stack:** Java 17/native Android SDK, aapt2/d8/zipalign/apksigner, Python standard-library verifier.

**Scope:** Local artifact spike approved via parent; no user records, external calls, install/uninstall, hosted changes, distribution, or claim of Android runtime fidelity.

- [x] Red: cover exact connected identity, rejection of online or ambiguous offline manifests, physically signed offline-vs-staging artifact distinction, and unchanged native payload.
- [x] Green: bind the Offline QA identity/manifest, make the app fail closed on nonconnected identity, omit account/owner initialization and route requests, and label unavailable Search actions without introducing sample results.
- [x] Local packaging: use existing compiled drawables/assets/dex; build in a private temporary directory, sign with a throwaway key, check exact payload and reject use as staging QA. Delete the test APK/key on exit.
- [x] Verify fresh native checks and both manifest lanes, keep the revision isolated, and document the first-run-only device walkthrough and gates.
