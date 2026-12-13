import Link from "next/link";
import { prisma } from "@/app/lib/prisma";
import ResetPasswordClient from "./ResetPasswordClient";

type Props = {
  searchParams: Promise<{ token?: string | string[] }>;
};

export default async function ResetPasswordPage({ searchParams }: Props) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : undefined;
  const record = token
    ? await prisma.verificationToken.findUnique({
        where: { token },
        select: { expires: true },
      })
    : null;

  if (token && record && record.expires.getTime() > Date.now()) {
    return <ResetPasswordClient token={token} />;
  }

  return (
    <div className="max-w-sm mx-auto mt-10">
      <h1 className="text-xl font-bold mb-4">Resetowanie hasła</h1>
      <p className="text-red-600" role="alert">
        {record
          ? "Link do resetowania hasła wygasł."
          : "Link do resetowania hasła został już użyty lub jest nieprawidłowy."}
      </p>
      <Link href="/forgot-password" className="mt-4 inline-block text-blue-700 underline">
        Poproś o nowy link
      </Link>
    </div>
  );
}
