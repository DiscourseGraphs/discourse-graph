import { getVersionWithDate } from "./getVersion";
import { buildExtensionTelemetryProperties } from "./extensionTelemetry";
import posthog from "posthog-js";
import type { CaptureResult } from "posthog-js";

let initialized = false;
const heldExceptions: Parameters<typeof posthog.captureException>[] = [];

const getLocalStorage = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

const cannotStart = (): boolean =>
  window.roamAlphaAPI.graph.isEncrypted ||
  window.roamAlphaAPI.graph.type === "offline";

export const initPostHog = (): void => {
  if (initialized) return;
  if (cannotStart()) return;
  const propertyDenylist = new Set([
    "$ip",
    "$device_id",
    "$geoip_city_name",
    "$geoip_latitude",
    "$geoip_longitude",
    "$geoip_postal_code",
    "$geoip_subdivision_1_name",
    "$raw_user_agent",
    "$referrer",
    "$referring_domain",
  ]);
  posthog.init("phc_SNMmBqwNfcEpNduQ41dBUjtGNEUEKAy6jTn63Fzsrax", {
    autocapture: false,
    disable_session_recording: true,
    api_host: "https://us.i.posthog.com",
    person_profiles: "identified_only",
    capture_pageview: false,
    property_denylist: [...propertyDenylist],
    before_send: (result: CaptureResult | null) => {
      if (result !== null) {
        result.properties = Object.fromEntries(
          Object.entries(result.properties).filter(
            ([k]) => !propertyDenylist.has(k),
          ),
        );
      }
      return result;
    },
    loaded: (posthog) => {
      const extensionTelemetry = buildExtensionTelemetryProperties({
        versionMetadata: getVersionWithDate(),
        storage: getLocalStorage(),
      });
      const userUid = window.roamAlphaAPI.user.uid() || "";
      const graphName = window.roamAlphaAPI.graph.name;
      const sessionTelemetry = {
        ...extensionTelemetry,
        graphName,
      };
      if (userUid) posthog.identify(userUid);
      posthog.register_for_session(sessionTelemetry);
      posthog.capture("Extension Loaded", sessionTelemetry);
      initialized = true;
      heldExceptions
        .splice(0)
        .forEach((args) => posthog.captureException(...args));
    },
  });
  /* eslint-enable @typescript-eslint/naming-convention  */
};

export const enablePostHog = (): void => {
  initPostHog();
  posthog.opt_in_capturing();
};

export const disablePostHog = (): void => {
  if (initialized) posthog.opt_out_capturing();
};

export const captureException = (
  ...args: Parameters<typeof posthog.captureException>
): void => {
  if (initialized) {
    posthog.captureException(...args);
    return;
  }
  if (!cannotStart()) heldExceptions.push(args);
};
