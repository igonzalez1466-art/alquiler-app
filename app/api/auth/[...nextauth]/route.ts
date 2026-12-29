import type { NextRequest } from "next/server";
import NextAuth from "next-auth/next";
import { requestAuthConfig } from "@/auth.config";

function handler(req: NextRequest, context: { params: Promise<{ nextauth: string[] }> }) {
  return NextAuth(req, context, requestAuthConfig());
}

export { handler as GET, handler as POST };
