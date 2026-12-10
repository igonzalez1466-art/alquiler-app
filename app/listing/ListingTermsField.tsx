import Link from "next/link";
import { LISTING_TERMS_FIELD, LISTING_TERMS_VERSION } from "@/app/lib/listingTerms";

export default function ListingTermsField({ required = false }: { required?: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm text-slate-800">
      <input className="mt-1" type="checkbox" name={LISTING_TERMS_FIELD}
        value={LISTING_TERMS_VERSION} required={required} />
      <span>Akceptuję <Link href="/regulamin" target="_blank" rel="noopener" className="underline">Regulamin serwisu MojaSzafa</Link>.</span>
    </label>
  );
}
