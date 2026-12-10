import { getFeatureFlag } from "~/components/settings/utils/accessors";

// Publishing to the web grants a node to the everyone pseudo-user, so any user can
// import it and anyone can read it without logging in. It stays off until the team
// decides what a published node should reach (ENG-2568). Set this to true to let the
// "Enable web publishing" admin flag turn it back on.
export const WEB_PUBLISHING_AVAILABLE = false;

export const isWebPublishingEnabled = (): boolean =>
  WEB_PUBLISHING_AVAILABLE && getFeatureFlag("Enable web publishing");
