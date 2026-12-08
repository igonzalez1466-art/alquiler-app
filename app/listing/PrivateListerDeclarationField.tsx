import {
  PRIVATE_LISTER_DECLARATION_FIELD,
  PRIVATE_LISTER_DECLARATION_TEXT,
  PRIVATE_LISTER_DECLARATION_VERSION,
} from "@/app/lib/privateListerDeclaration";

export default function PrivateListerDeclarationField({ required = false }: { required?: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm text-slate-800">
      <input className="mt-1" type="checkbox" name={PRIVATE_LISTER_DECLARATION_FIELD}
        value={PRIVATE_LISTER_DECLARATION_VERSION} required={required} />
      <span>{PRIVATE_LISTER_DECLARATION_TEXT}</span>
    </label>
  );
}
