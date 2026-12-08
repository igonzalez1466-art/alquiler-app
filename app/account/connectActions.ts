"use server";

import Stripe from "stripe";
import { redirect } from "next/navigation";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { isIsolatedStaging } from "@/app/lib/stagingCancellationCron";
import { approvedStripeLivePlatform, stripeAccountIdPattern } from "@/app/lib/stripeEventScope";

const qaPayoutOrigin = "https://mojaszafa-qa-payout-git-staging-inigos-projects-7b8237e1.vercel.app";
const qaPayoutDeployment = /^mojaszafa-qa-payout-[a-z0-9]+-inigos-projects-7b8237e1\.vercel\.app$/;
const stagingOrigin = "https://stagingmojaszafa.eu";
const canonicalDeployment = /^alquiler-app-staging-[a-z0-9]+-inigos-projects-7b8237e1\.vercel\.app$/;

function expressConfig() {
  const origin = process.env.NEXTAUTH_URL;
  const deployment = process.env.VERCEL_URL ?? "";
  if (origin === "https://mojaszafa.com" && canonicalDeployment.test(deployment)) {
    if (process.env.STRIPE_LIVE_EXPRESS_ENABLED !== "true") return null;
    const platformId = approvedStripeLivePlatform();
    const readKey = process.env.STRIPE_LIVE_EXPRESS_READ_KEY ?? "";
    const expressKey = process.env.STRIPE_LIVE_EXPRESS_SECRET_KEY ?? "";
    if (!platformId || !/^rk_live_[A-Za-z0-9]+$/.test(readKey) || !/^sk_live_[A-Za-z0-9]+$/.test(expressKey)) return null;
    return { live: true, readKey, expressKey, verifyPlatform: true, platformId } as const;
  }

  const qaPayout = origin === qaPayoutOrigin && qaPayoutDeployment.test(deployment);
  const generalStaging = origin === stagingOrigin && canonicalDeployment.test(deployment);
  if ((!qaPayout && !generalStaging) || !isIsolatedStaging()) return null;
  const readKey = process.env.STRIPE_SECRET_KEY ?? "";
  const expressKey = (qaPayout ? process.env.QA_PAYOUT_STRIPE_EXPRESS_SECRET_KEY : process.env.STAGING_STRIPE_EXPRESS_SECRET_KEY) ?? "";
  const readPattern = qaPayout ? /^rk_test_[A-Za-z0-9]+$/ : /^(sk|rk)_test_[A-Za-z0-9]+$/;
  if (!readPattern.test(readKey) || !/^sk_test_[A-Za-z0-9]+$/.test(expressKey)) return null;
  return { live: false, readKey, expressKey, verifyPlatform: generalStaging } as const;
}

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
  const config = expressConfig();
  if (!config) redirect("/account?payoutError=unavailable#wyplaty");
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { stripeAccountId: true } });
  if (!user?.stripeAccountId) redirect("/account#wyplaty");
  let url: string;
  try {
    if (!stripeAccountIdPattern.test(user.stripeAccountId)) throw new Error("Invalid Connect account ID");
    const reader = getStripe(config.readKey);
    const account = await reader.accounts.retrieve(user.stripeAccountId);
    const owner = account.metadata?.userId;
    if (account.id !== user.stripeAccountId ||
      (config.live ? owner !== userId : owner && owner !== userId) ||
      (account.type !== "express" && account.controller?.stripe_dashboard?.type !== "express")) {
      throw new Error("Invalid Express account");
    }

    const express = getStripe(config.expressKey);
    if (config.verifyPlatform) {
      const [platform, expressPlatform] = await Promise.all([
        reader.accounts.retrieve(), express.accounts.retrieve(),
      ]);
      if (!stripeAccountIdPattern.test(platform.id) || platform.id !== expressPlatform.id || platform.id === account.id ||
        (config.live && platform.id !== config.platformId)) {
        throw new Error("Stripe platforms do not match");
      }
    }
    if (config.live) {
      // Accounts v1 does not expose livemode. Use a read scoped to the connected account.
      const balance = await reader.balance.retrieve({}, { stripeAccount: account.id });
      if (balance.livemode !== true) throw new Error("Connect account is outside LIVE mode");
    }

    const link = await express.accounts.createLoginLink(user.stripeAccountId);
    const destination = new URL(link.url);
    if (destination.protocol !== "https:" || destination.origin !== "https://connect.stripe.com" || destination.username || destination.password) {
      throw new Error("Invalid destination");
    }
    url = link.url;
  } catch { redirect("/account?payoutError=unavailable#wyplaty"); }
  redirect(url);
}
