"use server";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { readPolandPlace } from "@/app/lib/polandLocation";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
export async function saveHomeLocation(form: FormData) {
  const session=await getSession();
  if(!session?.user?.id)redirect("/login?callbackUrl=/account");
  const place=form.get("intent")==="clear" ? null : readPolandPlace(form.get("city"),form.get("lat"),form.get("lng"));
  if(!place && form.get("intent")!=="clear")redirect("/account?locationError=1#lokalizacja");
  await prisma.user.update({where:{id:session.user.id},data:{homeCity:place?.city??null,homeLat:place?.lat??null,homeLng:place?.lng??null}});
  revalidatePath("/account");
  redirect("/account#lokalizacja");
}
