// app/verify-email/VerifyEmailClient.tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

export default function VerifyEmailClient() {
  const searchParams = useSearchParams();

  const emailFromUrl = searchParams.get("email") || "";
  const codeFromUrl = searchParams.get("code") || "";

  const [email, setEmail] = useState(emailFromUrl);
  const [code, setCode] = useState(codeFromUrl);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<"verified" | "alreadyVerified" | null>(null);
  const requestInProgress = useRef(false);

  const verify = useCallback(
    async (emailToVerify: string, codeToVerify: string) => {
      if (requestInProgress.current) return;
      requestInProgress.current = true;
      setError(null);
      setLoading(true);

      try {
        const res = await fetch("/api/auth/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: emailToVerify, code: codeToVerify }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string } | null;
        if (res.ok && data?.ok === true) {
          setResult("verified");
        } else if (data?.code === "EMAIL_ALREADY_VERIFIED") {
          setResult("alreadyVerified");
        } else {
          setError(data?.error || "Nie udało się zweryfikować e-maila. Spróbuj ponownie.");
        }
      } catch {
        setError("Nie udało się zweryfikować e-maila. Spróbuj ponownie.");
      } finally {
        requestInProgress.current = false;
        setLoading(false);
      }
    },
    []
  );

  // ⏳ Si llegó email+code por URL → verificar automáticamente
  useEffect(() => {
    if (emailFromUrl && codeFromUrl) {
      void verify(emailFromUrl, codeFromUrl);
    }
  }, [emailFromUrl, codeFromUrl, verify]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await verify(email, code);
  }

  if (result) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <section className="w-full max-w-sm bg-white p-6 rounded shadow text-center space-y-4">
          <h1 className="text-xl font-bold">Weryfikacja e-maila</h1>
          <p role="status" className="text-sm">
            {result === "verified" ? "E-mail został poprawnie zweryfikowany." : "E-mail jest już zweryfikowany."}
          </p>
          <Link href="/login" className="inline-block bg-blue-600 text-white rounded px-4 py-2">
            Zaloguj się
          </Link>
        </section>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-sm bg-white p-6 rounded shadow flex flex-col gap-3"
      >
        <h1 className="text-xl font-bold mb-2 text-center">Weryfikacja e-maila</h1>

        <input
          type="email"
          placeholder="E-mail"
          className="border rounded px-3 py-2"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        <input
          type="text"
          placeholder="Kod z e-maila"
          className="border rounded px-3 py-2"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
        />

        {error && <p role="alert" className="text-sm text-center text-red-700">{error}</p>}

        <button
          type="submit"
          disabled={loading}
          className="bg-blue-600 text-white rounded py-2 disabled:opacity-60"
        >
          {loading ? "Sprawdzam..." : "Potwierdź e-mail"}
        </button>
      </form>
    </div>
  );
}
