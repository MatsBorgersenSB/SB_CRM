import { test, expect } from "@playwright/test";

/**
 * Signed-in smoke for the primary workspaces.
 * Requires playwright/.auth/user.json (gitignored). The signed-in project
 * is omitted from playwright.config.ts when that file is missing.
 */
const workspaces = [
  { path: "/", nav: "Today", heading: "What needs attention" },
  { path: "/companies", nav: "Companies", heading: "Companies" },
  { path: "/contacts", nav: "People", heading: "People" },
  { path: "/opportunities", nav: "Opportunities", heading: "Opportunities" },
  { path: "/mail", nav: "Mail", heading: "Mail" },
] as const;

test.describe("Signed-in workspaces", () => {
  for (const workspace of workspaces) {
    test(`${workspace.nav} stays on ${workspace.path} and shows its heading`, async ({
      page,
    }) => {
      await page.goto(workspace.path);

      await expect(page).toHaveURL(
        workspace.path === "/" ? /\/$/ : new RegExp(`${workspace.path}(?:\\?|$)`),
      );
      await expect(page).not.toHaveURL(/\/auth\/signin/);
      await expect(page.getByRole("link", { name: workspace.nav, exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(
        page.getByRole("heading", { level: 1, name: workspace.heading }),
      ).toBeVisible();
    });
  }

  test("Activities stays on its route with the main workspace visible", async ({ page }) => {
    await page.goto("/activities");

    await expect(page).toHaveURL(/\/activities(?:\?|$)/);
    await expect(page).not.toHaveURL(/\/auth\/signin/);
    await expect(page.getByRole("link", { name: "Activities", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Activities view" }).getByRole("link", { name: "Table" }),
    ).toBeVisible();
  });

  test("Calendar view loads without hydration errors and shows Outlook sync status or meetings", async ({
    page,
  }) => {
    const hydrationErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error" && /hydrat/i.test(msg.text())) {
        hydrationErrors.push(msg.text());
      }
    });

    await page.goto("/activities?mode=calendar");

    await expect(page).toHaveURL(/\/activities\?mode=calendar/);
    await expect(page.getByRole("button", { name: "Sync Outlook" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New activity" })).toBeVisible();
    await expect(page.getByText(/Showing \d+ of \d+ Activities in range/)).toBeVisible();
    expect(hydrationErrors).toEqual([]);
  });
});
