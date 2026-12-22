"use client";

import {useState} from "react";
import {CATEGORIES, HOME_TYPES, sportItemTypes} from "@/app/lib/listingCategories";
import {COLORS, GENDER_OPTIONS, LISTING_SIZES, MATERIALS, SPORT_OPTIONS} from "@/app/lib/listingAttributes";
import GarmentTypeFields from "@/app/components/GarmentTypeFields";
import type {RequestAttributes} from "@/app/lib/szukamAttributes";

type Option = {value:string; label:string};
const optionList = (values:readonly string[]) => values.map(value=>({value,label:value}));
function Select({name,label,options,initial,required=false,onChange,value,disabled=false}: {name:string;label:string;options:readonly Option[];initial?:string|null;required?:boolean;onChange?:(value:string)=>void;value?:string;disabled?:boolean}) {
  return <label className="grid gap-1 text-sm font-medium">{label}<select name={name} className="ui-input" required={required} disabled={disabled} defaultValue={value===undefined ? initial??'' : undefined} value={value} onChange={event=>onChange?.(event.target.value)}><option value="">{required?'Wybierz':'Dowolny / wszystkie'}</option>{options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}
function Text({name,label,initial,maxLength=120,required=false}:{name:string;label:string;initial?:string|null;maxLength?:number;required?:boolean}) {
  return <label className="grid gap-1 text-sm font-medium">{label}<input name={name} className="ui-input" defaultValue={initial??''} maxLength={maxLength} required={required}/></label>;
}
export default function RequestFields({initialCategory='',initial={},required=false}:{initialCategory?:string;initial?:RequestAttributes;required?:boolean}) {
  const [category,setCategory]=useState(initialCategory);
  const [sport,setSport]=useState(initial.sport??'');
  const [itemType,setItemType]=useState(initial.itemType??'');
  const [gender,setGender]=useState(initial.gender??'');
  const reset = (next:string) => {setCategory(next);setSport('');setItemType('');setGender('');};
  return <div className="grid gap-3">
    <Select name="category" label="Kategoria" options={CATEGORIES} value={category} onChange={reset} required={required}/>
    {category && <div key={category} className="grid gap-3">
      {category==='FASHION' && <>
        <GarmentTypeFields required={required} garmentType={initialCategory===category?initial.garmentType??'':''} accessoryType={initialCategory===category?initial.accessoryType??'':''} initialOtherGarment={initial.otherGarmentType??''} initialOtherAccessory={initial.otherAccessoryType??''} inputClassName="ui-input"/>
        <Select name="gender" label="Płeć" options={GENDER_OPTIONS} required={required} value={gender} onChange={setGender}/>
        <Select name="size" label="Rozmiar" options={optionList(LISTING_SIZES)} required={required} initial={initial.size}/>
        <Select name="color" label="Kolor" options={COLORS} initial={initial.color}/>
        <Select name="material" label="Materiał główny" options={MATERIALS} initial={initial.material}/>
        {gender==='WOMAN' && <label><input type="checkbox" name="pregnancy" value="yes" defaultChecked={!!initial.pregnancy}/> Odzież ciążowa</label>}
      </>}
      {category==='SPORT' && <>
        <Select name="sport" label="Dyscyplina sportu" options={SPORT_OPTIONS} required={required} value={sport} onChange={value=>{setSport(value);setItemType('');}}/>
        {sport==='INNY' && <Text name="otherSport" label="Jaki sport?" initial={initial.otherSport} required={required}/>}
      </>}
      {category!=='FASHION' && <Select name="itemType" label="Rodzaj przedmiotu" options={optionList(category==='HOME'?HOME_TYPES:sportItemTypes(sport))} required={required} disabled={category==='SPORT'&&!sport} value={itemType} onChange={setItemType}/>}
      {category==='SPORT' && <>
        <Text name="dimensions" label="Rozmiar / wymiary" initial={initial.dimensions}/>
        <Select name="gender" label="Płeć (opcjonalnie)" options={GENDER_OPTIONS} initial={initial.gender}/>
        <Select name="size" label="Rozmiar odzieży / obuwia (opcjonalnie)" options={optionList(LISTING_SIZES)} initial={initial.size}/>
        <Select name="color" label="Kolor (opcjonalnie)" options={COLORS} initial={initial.color}/>
        <Select name="material" label="Materiał (opcjonalnie)" options={MATERIALS} initial={initial.material}/>
      </>}
      {category==='HOME' && <><Text name="model" label="Model" initial={initial.model}/><Text name="specifications" label="Parametry techniczne" initial={initial.specifications} maxLength={500}/></>}
      <Text name="marca" label="Marka" initial={initial.marca}/>
    </div>}
  </div>;
}
