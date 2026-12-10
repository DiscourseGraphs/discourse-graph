import type DiscourseGraphPlugin from "~/index";

// Publishing to the web grants a node to the everyone pseudo-user, so any user can
// import it and anyone can read it without logging in. It stays off until the team
// decides what a published node should reach (ENG-2568). Set this to true to let the
// webPublishingEnabled admin setting turn it back on.
export const WEB_PUBLISHING_AVAILABLE = false;

export const isWebPublishingEnabled = (plugin: DiscourseGraphPlugin): boolean =>
  WEB_PUBLISHING_AVAILABLE && plugin.settings.webPublishingEnabled === true;
