// auth.config.ts
import type { NextAuthOptions } from "next-auth";
import type { JWT } from "next-auth/jwt";
import CredentialsProvider from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import { prisma } from "@/app/lib/prisma";
import bcrypt from "bcryptjs";
import { Role } from "@prisma/client";

type AuthorizedUser = {
  id: string;
  email: string;
  name?: string | null;
  image?: string | null;
  role: Role;
};

type JWTWithRole = JWT & { role?: Role };

export const authConfig: NextAuthOptions = {
  adapter: PrismaAdapter(prisma),
  secret: process.env.AUTH_SECRET,
  pages: { signIn: "/login", signOut: "/logout", error: "/auth/error" },

  // 👇 importante: literal "jwt" (con NextAuthOptions tipado ya no se convierte en string)
  session: { strategy: "jwt" },

  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      profile(profile) {
        const email = profile.email?.trim().toLowerCase();
        if (profile.email_verified !== true || !email) {
          throw new Error("GOOGLE_EMAIL_NOT_VERIFIED");
        }
        return {
          id: profile.sub,
          email,
          name: profile.name ?? null,
          image: profile.picture ?? null,
        };
      },
      // Only a verified Google address can link. See linkAccount for pending registrations.
      allowDangerousEmailAccountLinking: true,
    }),
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "E-mail", type: "text" },
        password: { label: "Hasło", type: "password" },
      },
      async authorize(creds) {
        const email = String(creds?.email || "").toLowerCase().trim();
        const password = String(creds?.password || "");
        if (!email || !password) return null;

        const user = await prisma.user.findUnique({ where: { email } });
        if (!user || !user.passwordHash) return null;

        const ok = await bcrypt.compare(password, user.passwordHash);
        if (!ok) return null;

        if (!user.emailVerified) throw new Error("EMAIL_NOT_VERIFIED");

        const out: AuthorizedUser = {
          id: user.id,
          email: user.email ?? "",
          name: user.name ?? null,
          image: user.image ?? null,
          role: user.role,
        };

        return out;
      },
    }),
  ],

  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        // id
        if (typeof user.id === "string") token.sub = user.id;

        // role (solo seguro en tu AuthorizedUser)
        const role = (user as Partial<AuthorizedUser>).role;
        if (role) (token as JWTWithRole).role = role;
      }
      return token;
    },

    async session({ session, token }) {
      const t = token as JWTWithRole;

      if (session.user) {
        session.user.id = typeof t.sub === "string" ? t.sub : "";
        session.user.role = t.role ?? Role.USER;
      }

      return session;
    },
  },

  events: {
    async linkAccount({ user, account, profile }) {
      if (account.provider !== "google" || !profile.email) return;

      // An unconfirmed registration may have been started by somebody else.
      // Verify only the matching address and discard pending credentials atomically.
      // The condition also protects a password verified concurrently by its owner.
      await prisma.user.updateMany({
        where: { id: user.id, email: profile.email, emailVerified: null },
        data: {
          passwordHash: null,
          verificationCode: null,
          verificationExpiresAt: null,
          emailVerified: new Date(),
        },
      });
    },
  },

  debug: process.env.NODE_ENV !== "production",
};
