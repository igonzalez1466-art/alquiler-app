import { prisma } from "@/app/lib/prisma";
import { listPersonalHandoverAlerts, personalHandoverStageLabel } from "@/app/lib/personalHandoverReminders";
import { requireAdmin } from "../_lib/requireAdmin";

export default async function AdminBookingsPage() {
  await requireAdmin();

  const [alerts, bookings] = await Promise.all([
    listPersonalHandoverAlerts(),
    prisma.booking.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        listing: { select: { id: true, title: true } },
        renter: { select: { id: true, email: true, name: true } },
      },
    }),
  ]);

  return (
    <div>
      <h2 className="text-xl font-bold mb-3">Reservas</h2>

      {alerts.length > 0 && (
        <section aria-labelledby="personal-handover-alerts" className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4">
          <h3 id="personal-handover-alerts" className="font-semibold">Odbiory osobiste wymagające sprawdzenia</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {alerts.map(alert => (
              <li key={`${alert.id}-${alert.stage}`}>
                Rezerwacja #{alert.bookingNumber} · {personalHandoverStageLabel[alert.stage]} · {alert.hours} godz. bez potwierdzenia
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="overflow-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-gray-600">
            <tr>
              <th className="py-2">Fecha</th>
              <th className="py-2">Estado</th>
              <th className="py-2">Renter</th>
              <th className="py-2">Anuncio</th>
              <th className="py-2">Rango</th>
            </tr>
          </thead>
          <tbody>
            {bookings.map((b) => (
              <tr key={b.id} className="border-t">
                <td className="py-2">
                  {new Date(b.createdAt).toLocaleString()}
                </td>
                <td className="py-2">{b.status}</td>
                <td className="py-2">
                  {b.renter?.email ?? b.renter?.name ?? "-"}
                </td>
                <td className="py-2">{b.listing?.title ?? "-"}</td>
                <td className="py-2">
                  {new Date(b.startDate).toLocaleDateString()} →{" "}
                  {new Date(b.endDate).toLocaleDateString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
