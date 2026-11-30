import type Stripe from "stripe";

type AccountState = "missing" | "ready" | "incomplete" | "unavailable";
export function connectState(account: Stripe.Account): AccountState {
  return account.details_submitted && account.payouts_enabled && account.capabilities?.transfers === "active"
    ? "ready" : "incomplete";
}

const statuses: Partial<Record<string, string>> = {
  pending: "Oczekująca",
  in_transit: "W drodze",
  paid: "Zrealizowana",
  failed: "Nieudana",
  canceled: "Anulowana",
};

export function payoutStatusLabel(status: string) {
  return statuses[status] ?? "Status niedostępny";
}

export function payoutFailureReason(code: string | null) {
  switch (code) {
    case "account_closed": return "Rachunek bankowy jest zamknięty.";
    case "no_account":
    case "invalid_account_number": return "Bank nie rozpoznał rachunku.";
    case "account_frozen":
    case "account_restricted": return "Rachunek ma ograniczenia.";
    case "could_not_process":
    case "declined": return "Bank nie mógł przyjąć wypłaty.";
    default: return "Sprawdź szczegóły odrzucenia w panelu Stripe.";
  }
}

function scheduleLabel(payouts: Stripe.BalanceSettings.Payments.Payouts | null | undefined) {
  if (payouts?.status === "disabled") return "Wypłaty automatyczne wyłączone";
  switch (payouts?.schedule?.interval) {
    case "manual": return "Ręcznie · wypłaty automatyczne wyłączone";
    case "daily": return "Codziennie";
    case "weekly": {
      const days = { monday: "poniedziałek", tuesday: "wtorek", wednesday: "środa", thursday: "czwartek", friday: "piątek" };
      return ["Co tydzień", payouts.schedule.weekly_payout_days?.map(day => days[day]).join(", ")].filter(Boolean).join(" · ");
    }
    case "monthly":
      return ["Co miesiąc", payouts.schedule.monthly_payout_days?.join(", ")].filter(Boolean).join(" · dni miesiąca: ");
    default: return null;
  }
}

function value<T>(result: PromiseSettledResult<T>) {
  return result.status === "fulfilled" ? result.value : null;
}

export async function readBankPayouts(stripe: Stripe, account: Stripe.Account) {
  const options = { stripeAccount: account.id };
  const [accountsResult, settingsResult, balanceResult, payoutsResult] = await Promise.allSettled([
    stripe.accounts.listExternalAccounts(account.id, { object: "bank_account", limit: 100 }),
    stripe.balanceSettings.retrieve({}, options),
    stripe.balance.retrieve({}, options),
    stripe.payouts.list({ limit: 100 }, options),
  ]);
  const balance = value(balanceResult);
  const payouts = value(payoutsResult);
  if ((balance && balance.livemode !== false) || payouts?.data.some(row => row.livemode !== false)) return null;

  const accountList = value(accountsResult);
  const banks = accountList && !accountList.has_more
    ? accountList.data.flatMap(bank => bank.object === "bank_account"
      ? [{ id: bank.id, currency: bank.currency, last4: /^\d{4}$/.test(bank.last4) ? bank.last4 : null, preferred: bank.default_for_currency }]
      : [])
    : null;
  const bankPayouts = payouts?.data.filter(payout => payout.type === "bank_account");
  return {
    banks,
    schedule: scheduleLabel(value(settingsResult)?.payments.payouts),
    balance: balance && { available: balance.available, pending: balance.pending },
    history: bankPayouts?.slice(0, 25).map(payout => ({
      id: payout.id,
      currency: payout.currency,
      amount: payout.amount,
      created: payout.created,
      arrival: payout.arrival_date,
      stripeStatus: payout.status,
      failureCode: payout.status === "failed" ? payout.failure_code : null,
      status: payoutStatusLabel(payout.status),
      failure: payout.status === "failed" ? payoutFailureReason(payout.failure_code) : null,
    })) ?? null,
    hasOlder: Boolean(payouts?.has_more || (bankPayouts && bankPayouts.length > 25)),
  };
}

export type BankPayouts = NonNullable<Awaited<ReturnType<typeof readBankPayouts>>>;
export type { AccountState };
