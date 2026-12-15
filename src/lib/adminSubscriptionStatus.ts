export type AdminSubscription = {
  status: string;
  current_period_end: string | null;
  paddle_subscription_id: string | null;
};

export type AdminSubscriptionStatus =
  | "none"
  | "paying"
  | "trialing"
  | "trial_expired"
  | "canceled"
  | "other";

function isPaying(subscription: AdminSubscription) {
  if (subscription.status === "trialing") return false;
  if (subscription.paddle_subscription_id?.startsWith("local_trial_")) return false;
  return ["active", "past_due"].includes(subscription.status);
}

function isTrial(subscription: AdminSubscription) {
  return subscription.status === "trialing" || subscription.paddle_subscription_id?.startsWith("local_trial_");
}

export function getAdminSubscriptionStatus(
  subscription: AdminSubscription | null,
  now: number,
): AdminSubscriptionStatus {
  if (!subscription) return "none";
  if (isPaying(subscription)) return "paying";
  if (isTrial(subscription)) {
    const endMs = subscription.current_period_end
      ? new Date(subscription.current_period_end).getTime()
      : null;
    return endMs !== null && endMs > now ? "trialing" : "trial_expired";
  }
  if (subscription.status === "canceled") return "canceled";
  return "other";
}

export function getAdminSubscriptionCounts(
  subscriptions: Array<AdminSubscription | null>,
  now: number,
) {
  const counts = { paying: 0, trialing: 0, trialExpired: 0 };
  for (const subscription of subscriptions) {
    const status = getAdminSubscriptionStatus(subscription, now);
    if (status === "paying") counts.paying += 1;
    if (status === "trialing") counts.trialing += 1;
    if (status === "trial_expired") counts.trialExpired += 1;
  }
  return counts;
}
