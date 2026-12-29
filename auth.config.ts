// auth.config.ts
import type { NextAuthOptions } from "next-auth";
import type { AdapterAccount } from "next-auth/adapters";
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

type JWTWithRole = JWT & { role?: Role; adminGeneration?: number };

// Tokens issued before the Google incident have no generation. Never upgrade
// an old session on refresh. Only a fresh sign-in can mint an admin session.
const adminGeneration = 1;

function googleEmail(profile?: { email?: string; email_verified?: boolean }) {
  return profile?.email_verified === true ? profile.email?.trim().toLowerCase() : undefined;
}

export const authConfig: NextAuthOptions = {
  secret: process.env.AUTH_SECRET,
  pages: { signIn: "/login", signOut: "/logout", error: "/auth/error" },

  // 👇 importante: literal "jwt" (con NextAuthOptions tipado ya no se convierte en string)
  session: { strategy: "jwt" },

  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      authorization: { params: { scope: "openid email profile", prompt: "select_account" } },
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
    async signIn({ user, account, profile }) {
      if (account?.provider !== "google") return true;
      const email = googleEmail(profile);
      return !!email && email === user.email && profile?.sub === account.providerAccountId;
    },

    async jwt({ token, user, account, profile }) {
      const current = token as JWTWithRole;
      if (user && account?.provider === "google" &&
          (!googleEmail(profile) || googleEmail(profile) !== user.email ||
            profile?.sub !== account.providerAccountId)) {
        throw new Error("GOOGLE_IDENTITY_MISMATCH");
      }
      if (user) {
        // id
        if (typeof user.id === "string") token.sub = user.id;

        // role (solo seguro en tu AuthorizedUser)
        const role = (user as Partial<AuthorizedUser>).role;
        if (role) (token as JWTWithRole).role = role;
      }
      if (!current.sub) throw new Error("MISSING_SESSION_USER");
      if (!user && current.role === Role.ADMIN && current.adminGeneration !== adminGeneration) {
        throw new Error("REVOKED_ADMIN_SESSION");
      }
      // Legacy tokens without a role can also carry an administrator's ID.
      if (user || current.role !== Role.USER) {
        const owner = await prisma.user.findUnique({
          where: { id: current.sub },
          select: { role: true, email: true, accounts: {
            where: { provider: "google" }, select: { id: true }, take: 2,
          } },
        });
        if (!owner || owner.email !== token.email || (current.role && current.role !== owner.role)) {
          throw new Error("SESSION_OWNER_MISMATCH");
        }
        if (owner.role === Role.ADMIN) {
          if (owner.accounts.length > 1 || (!user && current.adminGeneration !== adminGeneration)) {
            throw new Error("REVOKED_ADMIN_SESSION");
          }
          current.adminGeneration = adminGeneration;
        }
        current.role = owner.role;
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

// NextAuth v4 may choose the active session as the owner of an unlinked
// Google identity. Bind the verified profile to this request only, before
// the adapter writes. The linkAccount event would already be too late.
export function requestAuthConfig(): NextAuthOptions {
  const adapter = PrismaAdapter(prisma);
  let identity: { email: string; sub: string } | undefined;
  return {
    ...authConfig,
    callbacks: {
      ...authConfig.callbacks,
      async signIn(input) {
        identity = undefined;
        if (await authConfig.callbacks!.signIn!(input) !== true) return false;
        if (input.account?.provider === "google") {
          identity = { email: googleEmail(input.profile)!, sub: input.account.providerAccountId };
        }
        return true;
      },
    },
    adapter: {
      ...adapter,
      async linkAccount(data: AdapterAccount) {
        const proof = identity;
        identity = undefined;
        if (!proof || data.provider !== "google" || data.providerAccountId !== proof.sub) {
          throw new Error("GOOGLE_IDENTITY_MISMATCH");
        }
        return prisma.$transaction(async tx => {
          const owner = await tx.user.findUnique({
            where: { id: data.userId },
            select: { email: true, accounts: { where: { provider: "google" }, select: { id: true }, take: 1 } },
          });
          if (owner?.email !== proof.email || owner.accounts.length) {
            throw new Error("GOOGLE_OWNER_MISMATCH");
          }
          return tx.account.create({ data });
        }, { isolationLevel: "Serializable" });
      },
    },
  };
}
