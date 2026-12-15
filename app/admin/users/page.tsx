import { prisma } from "@/app/lib/prisma";
import { requireAdmin } from "../_lib/requireAdmin";
import { moderateMarketplaceAccount } from "./actions";

export default async function AdminUsersPage() {
  await requireAdmin();

  const users = await prisma.user.findMany({
    orderBy: { email: "asc" },
    take: 200,
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      emailVerified: true,
      marketplaceSuspendedAt: true,
      marketplaceSuspensionReason: true,
    },
  });

  return (
    <div>
      <h2 className="text-xl font-bold mb-3">Usuarios</h2>

      <div className="overflow-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-gray-600">
            <tr>
              <th className="py-2">Email</th>
              <th className="py-2">Nombre</th>
              <th className="py-2">Role</th>
              <th className="py-2">Verificado</th>
              <th className="py-2">Moderacja konta</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-t">
                <td className="py-2">{u.email ?? "-"}</td>
                <td className="py-2">{u.name ?? "-"}</td>
                <td className="py-2">{u.role}</td>
                <td className="py-2">{u.emailVerified ? "Sí" : "No"}</td>
                <td className="py-2">{u.role === "USER" && <>
                  {u.marketplaceSuspensionReason && <p className="text-xs">{u.marketplaceSuspensionReason}</p>}
                  <form action={moderateMarketplaceAccount} className="space-y-2">
                    <input type="hidden" name="userId" value={u.id} />
                    {!u.marketplaceSuspendedAt && <label className="block text-xs">Notatka wewnętrzna — powód zawieszenia
                      <input name="reason" required maxLength={1000} className="block w-full rounded border p-1" />
                    </label>}
                    {!u.marketplaceSuspendedAt && <label className="block text-xs">Powód przekazywany użytkownikowi
                      <textarea name="userReason" required maxLength={1000} rows={3} className="block w-full rounded border p-1" />
                      <span className="block text-slate-600">Nie wpisuj danych zgłaszającego ani informacji poufnych.</span>
                    </label>}
                    <button name="operation" value={u.marketplaceSuspendedAt ? "restore" : "suspend"} className="ui-btn text-xs">
                      {u.marketplaceSuspendedAt ? "Przywróć konto" : "Zawieś konto"}
                    </button>
                  </form>
                </>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
