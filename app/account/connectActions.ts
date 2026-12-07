"use server";

import Stripe from "stripe";
import { redirect } from "next/navigation";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";

const qaPayoutOrigin = "https://mojaszafa-qa-payout-git-staging-inigos-projects-7b8237e1.vercel.app";
const qaPayoutDeployment = /^mojaszafa-qa-payout-[a-z0-9]+-inigos-projects-7b8237e1\.vercel\.app$/;

function getStripe(secretKey = process.env.STRIPE_SECRET_KEY) {

  if (!secretKey) {
    throw new Error("Brak STRIPE_SECRET_KEY");
  }

  return new Stripe(secretKey, {
    apiVersion: "2025-09-30.clover",
    timeout: 8000,
    maxNetworkRetries: 0,
  });
}

function getAppUrl() {
  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXTAUTH_URL ||
    process.env.AUTH_URL;

  if (!baseUrl) {
    throw new Error("Brak adresu aplikacji");
  }

  return baseUrl.replace(/\/$/, "");
}

export async function startStripeConnectOnboarding() {
  const session = await getSession();
  const userId = session?.user?.id;

  if (!userId) {
    redirect("/login?callbackUrl=/account");
  }

  const user = await prisma.user.findUnique({
    where: {
      id: userId,
    },
    select: {
      id: true,
      email: true,
      stripeAccountId: true,
    },
  });

  if (!user) {
    throw new Error("UĹĽytkownik nie istnieje");
  }

  const stripe = getStripe();

  let stripeAccountId = user.stripeAccountId;

  if (!stripeAccountId) {
    const account = await stripe.accounts.create({
      type: "express",
      country: "PL",
      email: user.email ?? undefined,
      capabilities: {
        transfers: {
          requested: true,
        },
      },
      metadata: {
        userId: user.id,
      },
    });

    stripeAccountId = account.id;

    await prisma.user.update({
      where: {
        id: user.id,
      },
      data: {
        stripeAccountId,
      },
    });
  }

  const appUrl = getAppUrl();

  const accountLink = await stripe.accountLinks.create({
    account: stripeAccountId,
    refresh_url: `${appUrl}/account?stripe=refresh`,
    return_url: `${appUrl}/account?stripe=return`,
    type: "account_onboarding",
  });

  redirect(accountLink.url);
}
export async function openStripeConnectDashboard() {
  const userId = (await getSession())?.user?.id;
  if (!userId) redirect("/login?callbackUrl=/account");
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { stripeAccountId: true } });
  if (!user?.stripeAccountId) redirect("/account#wyplaty");
  let url: string;
  try {
    const expressKey = process.env.QA_PAYOUT_STRIPE_EXPRESS_SECRET_KEY;
    if (process.env.NEXTAUTH_URL !== qaPayoutOrigin ||
      !qaPayoutDeployment.test(process.env.VERCEL_URL ?? "") || !isIsolatedStaging() ||
      !/^rk_test_[A-Za-z0-9]+$/.test(process.env.STRIPE_SECRET_KEY ?? "") ||
      !expressKey || !/^sk_test_[A-Za-z0-9]+$/.test(expressKey)) {
      throw new Error("QA PAYOUT Express is unavailable");
    }

    const account = await getStripe().accounts.retrieve(user.stripeAccountId);
    if (account.id !== user.stripeAccountId ||
      (account.metadata?.userId && account.metadata.userId !== userId) ||
      (account.type !== "express" && account.controller?.stripe_dashboard?.type !== "express")) {
      throw new Error("Invalid Express account");
    }

    const link = await getStripe(expressKey).accounts.createLoginLink(user.stripeAccountId);
    const destination = new URL(link.url);
    if (destination.origin !== "https://connect.stripe.com" || destination.username || destination.password) {
      throw new Error("Invalid destination");
    }
    url = link.url;
  } catch { redirect("/account?payoutError=unavailable#wyplaty"); }
  redirect(url);
}
