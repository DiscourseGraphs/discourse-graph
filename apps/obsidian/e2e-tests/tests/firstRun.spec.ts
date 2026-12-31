import { waitForIndex } from "../support/obsidianApp";
import { expect, test } from "../support/fixtures";
import {
  closeSettings,
  expectNodeOnDisk,
  readPluginData,
  runCommand,
  submitNodeModal,
} from "../support/actions";

test.describe("First run", () => {
  test.use({ pluginEnabled: false, restrictedMode: true });

  test("turn on community plugins, enable the plugin, make a first node", async ({
    obsidian,
    page,
    step,
  }) => {
    await step("Open settings and turn on community plugins", async () => {
      await page
        .locator(".workspace-drawer-vault-actions .clickable-icon")
        .last()
        .click();
      const settings = page.locator(".modal.mod-settings");
      await settings
        .locator(".vertical-tab-nav-item")
        .filter({ hasText: "Community plugins" })
        .click();
      await settings
        .getByRole("button", {
          name: /Turn on community plugins|Exit Restricted mode/,
        })
        .click();
    });

    await step("Enable Datacore, then Discourse Graph", async () => {
      const settings = page.locator(".modal.mod-settings");
      for (const name of ["Datacore", "Discourse Graph"]) {
        const toggle = settings
          .locator(".setting-item")
          .filter({ hasText: name })
          .locator(".checkbox-container");
        await toggle.click();
        await expect(toggle).toHaveClass(/is-enabled/);
      }
      await closeSettings(page);
      await waitForIndex(page);
    });

    await step("The default node and relation types are in place", async () => {
      await expect(
        page.locator(
          '.side-dock-ribbon-action[aria-label*="discourse context"]',
        ),
      ).toBeVisible();
      await expect
        .poll(() => readPluginData(obsidian).nodeTypes.map(({ name }) => name))
        .toEqual(["Question", "Claim", "Evidence", "Source"]);
      expect(
        readPluginData(obsidian).relationTypes.map(({ label }) => label),
      ).toEqual(["supports", "opposes", "informs", "derived from"]);
    });

    await step("Create a first question", async () => {
      await runCommand(page, "Create discourse node");
      await submitNodeModal(page, {
        type: "Question",
        title: "What drives coral bleaching",
      });
      await expectNodeOnDisk(obsidian, {
        file: "QUE - What drives coral bleaching.md",
        type: "Question",
      });
    });
  });
});
