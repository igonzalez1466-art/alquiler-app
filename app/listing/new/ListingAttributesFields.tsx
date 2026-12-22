"use client";

import { useState } from "react";

export default function ListingAttributesFields({ inputClassName, labelClassName, initial }: {
  inputClassName: string;
  labelClassName: string;
  initial?: { gender: string | null; pregnancy: boolean };
}) {
  const [gender, setGender] = useState(initial?.gender ?? "");
  const [pregnancy, setPregnancy] = useState(initial?.pregnancy ?? false);

  return <>
    <div>
      <label className={labelClassName} htmlFor="gender">Płeć</label>
      <select id="gender" name="gender" required value={gender} onChange={(event) => setGender(event.target.value)} className={`${inputClassName} mt-1`}>
        <option value="">Wybierz</option>
        <option value="WOMAN">Kobieta</option>
        <option value="MAN">Mężczyzna</option>
        <option value="UNISEX">Unisex</option>
        <option value="KIDS">Dziecko</option>
      </select>
    </div>

    {gender === "WOMAN" && <label className="md:col-span-2 inline-flex items-center gap-2 text-sm font-medium text-gray-800">
      <input type="checkbox" name="pregnancy" value="yes" checked={pregnancy} onChange={event => setPregnancy(event.target.checked)} className="h-4 w-4" />
      Odzież ciążowa
    </label>}
  </>;
}
