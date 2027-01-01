import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import ContactPage from "./ContactPage";
import CookiesPage from "./CookiesPage";
import MicrophoneTestPage from "./MicrophoneTestPage";
import PricingPage from "./PricingPage";
import PrivacyPage from "./PrivacyPage";
import RecordVideoOnlinePage from "./RecordVideoOnlinePage";
import RefundPage from "./RefundPage";
import TermsPage from "./TermsPage";
import WebcamTestPage from "./WebcamTestPage";
import WebcamVsPhonePage from "./WebcamVsPhonePage";
import WebcameraIoAlternativePage from "./WebcameraIoAlternativePage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/microphone-test/": MicrophoneTestPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/record-video-online/": RecordVideoOnlinePage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
  "/webcam-test/": WebcamTestPage,
  "/webcam-recorder-vs-phone-camera/": WebcamVsPhonePage,
  "/webcamera-io-alternative/": WebcameraIoAlternativePage,
};

