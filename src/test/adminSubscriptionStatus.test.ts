import { describe, expect, it } from "vitest";
import {
  getAdminSubscriptionCounts,
  getAdminSubscriptionStatus,
  type AdminSubscription,
} from "@/lib/adminSubscriptionStatus";

const NOW = new Date("2026-12-15T23:00:00.000Z").getTime();

function subscription(overrides: Partial<AdminSubscription> = {}): AdminSubscription {
  return {
    status: "trialing",
    current_period_end: "2026-12-16T23:00:00.000Z",
    paddle_subscription_id: "local_trial_test",
    ...overrides,
  };
}

describe("stato delle prove in Gestione piattaforma", () => {
  it("mostra «In prova» solo con una scadenza futura", () => {
    expect(getAdminSubscriptionStatus(subscription(), NOW)).toBe("trialing");
  });

  it("mostra «Prova scaduta» con una scadenza passata", () => {
    expect(getAdminSubscriptionStatus(subscription({ current_period_end: "2026-12-15T22:59:59.999Z" }), NOW))
      .toBe("trial_expired");
  });

  it("considera scaduta la prova esattamente all'istante di scadenza", () => {
    expect(getAdminSubscriptionStatus(subscription({ current_period_end: "2026-12-15T23:00:00.000Z" }), NOW))
      .toBe("trial_expired");
  });

  it("lascia pagante un account attivo anche con una vecchia scadenza", () => {
    const active = subscription({
      status: "active",
      current_period_end: "2026-01-01T00:00:00.000Z",
      paddle_subscription_id: "sub_paddle_active",
    });
    expect(getAdminSubscriptionStatus(active, NOW)).toBe("paying");
  });

  it("calcola i conteggi dagli stessi stati mostrati nelle righe", () => {
    const subscriptions = [
      subscription(),
      subscription({ current_period_end: "2026-12-14T23:00:00.000Z" }),
      subscription({ status: "active", paddle_subscription_id: "sub_paddle_active" }),
      subscription({ status: "canceled", paddle_subscription_id: "sub_paddle_canceled" }),
    ];

    expect(getAdminSubscriptionCounts(subscriptions, NOW)).toEqual({
      paying: 1,
      trialing: 1,
      trialExpired: 1,
    });
    expect(subscriptions.map((sub) => getAdminSubscriptionStatus(sub, NOW))).toEqual([
      "trialing",
      "trial_expired",
      "paying",
      "canceled",
    ]);
  });
});
