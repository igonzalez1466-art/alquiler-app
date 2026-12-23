"use server";

import { randomUUID } from "node:crypto";
import { put, del } from "@vercel/blob";
import { revalidatePath } from "next/cache";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { profilePhotoUrl } from "@/app/lib/profileAvatar";
import { encodeProfilePhoto } from "@/app/lib/profilePhoto";

type PhotoState = { error?: string; success?: string };

export async function updateProfilePhoto(_previous: PhotoState, form: FormData): Promise<PhotoState> {
  const session = await getSession();
  const id = session?.user?.id;
  if (!id) return { error: "Zaloguj się, aby zmienić zdjęcie." };
  const user = await prisma.user.findUnique({ where: { id }, select: { image: true, marketplaceSuspendedAt: true } });
  if (!user) return { error: "Nie znaleziono konta." };
  const remove = form.get("intent") === "remove";
  if (!remove && user.marketplaceSuspendedAt) return { error: "Konto ma ograniczony dostęp. Nie można dodać zdjęcia." };
  let newPhoto: string | null = null;
  try {
    if (!remove) {
      const file = form.get("photo");
      if (!(file instanceof File)) return { error: "Wybierz zdjęcie." };
      const data = await encodeProfilePhoto(file);
      const blob = await put(`profiles/${randomUUID()}.webp`, data, { access: "public", contentType: "image/webp", addRandomSuffix: false });
      newPhoto = profilePhotoUrl(blob.url);
      if (!newPhoto) throw new Error("Nie udało się zapisać zdjęcia.");
    }
    const result = await prisma.user.updateMany({ where: { id, image: user.image, ...(!remove ? { marketplaceSuspendedAt: null } : {}) }, data: { image: newPhoto } });
    if (result.count !== 1) throw new Error("Profil został zmieniony. Odśwież stronę i spróbuj ponownie.");
  } catch (error) {
    if (newPhoto) await del(newPhoto).catch(() => undefined);
    const message = error instanceof Error && /^(Wybierz zdjęcie|Nie można odczytać|Profil został zmieniony)/.test(error.message) ? error.message : "Nie udało się zmienić zdjęcia. Spróbuj ponownie.";
    return { error: message };
  }
  const oldPhoto = profilePhotoUrl(user.image);
  if (oldPhoto && oldPhoto !== newPhoto) await del(oldPhoto).catch(() => undefined);
  revalidatePath("/account");
  revalidatePath(`/users/${id}`);
  return { success: remove ? "Usunięto zdjęcie profilowe." : "Zapisano zdjęcie profilowe." };
}
