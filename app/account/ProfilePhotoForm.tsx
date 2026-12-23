"use client";
import { useActionState } from "react";
import { profilePhotoUrl } from "@/app/lib/profileAvatar";
import { updateProfilePhoto } from "./profilePhotoActions";

export default function ProfilePhotoForm({ image, suspended }: { image: string | null; suspended: boolean }) {
  const [state, action, pending] = useActionState(updateProfilePhoto, {});
  const hasPhoto = !!profilePhotoUrl(image);
  if (suspended && !image) return null;
  return <details id="zdjecie-profilowe" className="mt-4 scroll-mt-24">
    <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-semibold text-violet-700 hover:text-violet-900 [&::-webkit-details-marker]:hidden">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><rect x="3" y="6" width="18" height="14" rx="3"/><path d="m8 6 2-3h4l2 3"/><circle cx="12" cy="13" r="3"/></svg>
      {suspended ? "Usuń zdjęcie profilowe" : hasPhoto ? "Zmień zdjęcie profilowe" : "Dodaj zdjęcie profilowe"}
    </summary>
    <div className="mt-3 space-y-3 rounded-xl border border-violet-100 bg-white/80 p-3">
      <p className="text-xs leading-relaxed text-slate-600">Zdjęcie jest opcjonalne i widoczne na Twoim profilu publicznym. Bez zdjęcia wyświetlimy inicjały.</p>
      {!suspended && <form action={action} className="space-y-2">
        <label className="block text-xs font-medium text-slate-700" htmlFor="profile-photo">Wybierz zdjęcie (JPG, PNG, WebP, maks. 5 MB)</label>
        <input id="profile-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" required disabled={pending} className="block w-full min-w-0 text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-violet-50 file:px-3 file:py-2 file:font-semibold file:text-violet-700"/>
        <button name="intent" value="upload" disabled={pending} className="ui-btn ui-btn-primary">Zapisz zdjęcie</button>
      </form>}
      {image && <form action={action}><button name="intent" value="remove" disabled={pending} className="ui-btn">Usuń zdjęcie</button></form>}
      {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {state.success && <p role="status" className="text-sm text-emerald-700">{state.success}</p>}
    </div>
  </details>;
}
