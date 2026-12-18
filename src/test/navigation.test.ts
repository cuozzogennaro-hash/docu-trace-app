import { describe, expect, it } from "vitest";
import { ADMIN_OPERATOR_RESTRICTED, buildAdminGroups } from "@/components/AppShell";
import { ACTIVITY_LABELS, NAV_VISIBILITY, type ActivityProfile } from "@/hooks/useActivityProfile";

const profiles = Object.keys(ACTIVITY_LABELS) as ActivityProfile[];

describe("navigazione Fornitori", () => {
  it.each(profiles)("è in Magazzino subito dopo Ingresso merci per il profilo %s", (profile) => {
    const warehouse = buildAdminGroups(profile).find((group) => group.key === "magazzino");
    expect(warehouse?.items.map((item) => item.to)).toEqual([
      "/ingresso",
      "/fornitori",
      "/produzione",
      "/archivio",
      "/ricorrenti",
      "/scadenze",
    ]);
    expect(warehouse?.items[1]).toMatchObject({ label: "Fornitori" });
  });

  it.each(profiles)("resta visibile nel menu del titolare per il profilo %s", (profile) => {
    expect(NAV_VISIBILITY[profile].has("/fornitori")).toBe(true);
  });

  it("non diventa visibile agli operatori amministratori, come il collegamento in Report HACCP", () => {
    expect(ADMIN_OPERATOR_RESTRICTED).toContain("/report");
    expect(ADMIN_OPERATOR_RESTRICTED).toContain("/fornitori");
  });
});
