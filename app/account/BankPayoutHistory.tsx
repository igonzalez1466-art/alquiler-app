import { currencyAmount } from "@/app/lib/stripeFinance";
import { openStripeConnectDashboard } from "./connectActions";
import type { AccountState, BankPayouts } from "./bankPayouts";

const unknown = "Dane niedostępne";
const date = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeZone: "Europe/Warsaw" });
const displayDate = (timestamp: number) => timestamp > 0 ? date.format(timestamp * 1000) : "Brak daty";
const connectLabels: Record<AccountState, string> = {
  missing: "Konto niepołączone",
  ready: "Konto aktywne",
  incomplete: "Konto wymaga weryfikacji lub uzupełnienia danych",
  unavailable: unknown,
};

function balanceLabel(balance: BankPayouts["balance"], kind: "available" | "pending") {
  if (!balance) return unknown;
  return balance[kind].map(row => currencyAmount(row.amount, row.currency)).join(" · ") || "Brak pozycji salda";
}

export default function BankPayoutHistory({ state, data, express }: {
  state: AccountState;
  data: BankPayouts | null;
  express: boolean;
}) {
  return <section aria-labelledby="bank-payout-title" className="space-y-4 border-t border-slate-200 pt-4">
    <h3 id="bank-payout-title" className="font-semibold text-slate-900">Wypłaty na konto bankowe</h3>
    <p className="text-sm text-slate-600">Po rozliczeniu wynajmu środki trafiają na Twoje saldo Stripe Connect. Wypłata bankowa to osobny ruch z salda Stripe na Twój rachunek.</p>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="text-slate-500">Status Stripe Connect</dt><dd>{connectLabels[state]}</dd></div>
      <div><dt className="text-slate-500">Wypłaty automatyczne</dt><dd>{data?.schedule ?? unknown}</dd></div>
      <div><dt className="text-slate-500">Rachunki bankowe</dt>
        <dd>{!data?.banks ? unknown : !data.banks.length ? "Brak rachunku bankowego" :
          <ul>{data.banks.map(bank => <li key={bank.id}>{bank.last4 ? `•••• ${bank.last4}` : "Końcówka niedostępna"} · {bank.currency.toUpperCase()}{bank.preferred ? " · domyślny" : ""}</li>)}</ul>}
        </dd>
      </div>
      <div><dt className="text-slate-500">Saldo dostępne w Stripe</dt><dd>{balanceLabel(data?.balance ?? null, "available")}</dd></div>
      <div><dt className="text-slate-500">Saldo oczekujące w Stripe</dt><dd>{balanceLabel(data?.balance ?? null, "pending")}</dd></div>
    </dl>
    <h4 className="font-semibold text-slate-900">Historia wypłat bankowych</h4>
    {!data?.history ? <p className="text-sm">{unknown}</p> : !data.history.length ?
      <p className="text-sm text-slate-600">{data.hasOlder ? "Brak wypłat bankowych w ostatnich operacjach Stripe." : "Brak wypłat bankowych."}</p> :
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-slate-200 text-slate-600">
            <th scope="col" className="p-2">Kwota</th><th scope="col" className="p-2">Zlecono</th>
            <th scope="col" className="p-2">Przewidywana data wpływu</th><th scope="col" className="p-2">Status</th>
          </tr></thead>
          <tbody>{data.history.map(row => <tr key={row.id} className="border-b border-slate-100 align-top">
            <td className="p-2 font-medium whitespace-nowrap">{currencyAmount(row.amount, row.currency)}</td>
            <td className="p-2">{displayDate(row.created)}</td><td className="p-2">{displayDate(row.arrival)}</td>
            <td className="p-2">{row.status}{row.failure && <p className="text-rose-700">{row.failure}</p>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    {data?.hasOlder && <p className="text-sm text-slate-600">Starsze wypłaty znajdziesz w panelu Stripe.</p>}
    <p className="text-sm text-slate-600">Jedna wypłata może obejmować kilka rezerwacji. Tutaj widzisz kwotę całej wypłaty. Rozliczenia poszczególnych rezerwacji znajdziesz w historii transakcji.</p>
    {express && <form action={openStripeConnectDashboard}><button type="submit" className="ui-btn">Otwórz Stripe Express, aby sprawdzić lub zaktualizować dane bankowe</button></form>}
  </section>;
}
