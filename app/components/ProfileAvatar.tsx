import Image from "next/image";
import { profileInitials, profilePhotoUrl } from "@/app/lib/profileAvatar";

export default function ProfileAvatar({ name, image, className = "h-20 w-20 text-2xl" }: {
  name?: string | null; image?: string | null; className?: string;
}) {
  const photo = profilePhotoUrl(image);
  return <span className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-violet-100 font-bold text-violet-800 ${className}`}>
    {photo ? <Image src={photo} alt="" fill unoptimized sizes="160px" className="object-cover" /> : <span aria-hidden="true">{profileInitials(name)}</span>}
  </span>;
}
