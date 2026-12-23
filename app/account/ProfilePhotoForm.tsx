"use client";
import { useActionState } from "react";
import ProfileAvatar from "@/app/components/ProfileAvatar";
import { profilePhotoUrl } from "@/app/lib/profileAvatar";
import { updateProfilePhoto } from "./profilePhotoActions";

export default function ProfilePhotoForm({ name, image, suspended }: { name: string | null; image: string | null; suspended: boolean }) {
  const [state, action, pending] = useActionState(updateProfilePhoto, {});
  return <section id="zdjecie-profilowe" className="surface-card scroll-mt-24 space-y-4 p-5 sm:p-6">
    <h2 className="text-lg font-bold">Zdjęcie profilowe</h2>
    <div className="flex items-center gap-4"><ProfileAvatar name={name} image={image} /><p className="text-sm text-slate-600">Zdjęcie jest opcjonalne i widoczne na Twoim profilu publicznym. Bez zdjęcia wyświetlimy inicjały.</p></div>
    {!suspended && <form action={action} className="space-y-3">
      <label className="block text-sm font-medium" htmlFor="profile-photo">Wybierz zdjęcie (JPG, PNG, WebP, maks. 5 MB)</label>
      <input id="profile-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" required disabled={pending} className="block w-full text-sm"/>
      <button name="intent" value="upload" disabled={pending} className="ui-btn ui-btn-primary">{profilePhotoUrl(image) ? "Zmień zdjęcie" : "Dodaj zdjęcie"}</button>
    </form>}
    {image && <form action={action}><button name="intent" value="remove" disabled={pending} className="ui-btn">Usuń zdjęcie</button></form>}
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    {state.success && <p role="status" className="text-sm text-emerald-700">{state.success}</p>}
  </section>;
}
