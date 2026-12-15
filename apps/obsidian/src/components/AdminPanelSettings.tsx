import { useState } from "react";
import { usePlugin } from "./PluginContext";
import { WEB_PUBLISHING_AVAILABLE } from "~/utils/webPublishing";

export const AdminPanelSettings = () => {
  const plugin = usePlugin();
  const [webEnabled, setWebEnabled] = useState(
    plugin.settings.webPublishingEnabled === true,
  );

  return (
    <div className="general-settings">
      {WEB_PUBLISHING_AVAILABLE && (
        <label className="setting-item">
          <span className="setting-item-info">Publish to the web</span>
          <input
            type="checkbox"
            checked={webEnabled}
            onChange={(event) => {
              const enabled = event.target.checked;
              plugin.settings.webPublishingEnabled = enabled;
              setWebEnabled(enabled);
              void plugin.saveSettings();
            }}
          />
        </label>
      )}
    </div>
  );
};
