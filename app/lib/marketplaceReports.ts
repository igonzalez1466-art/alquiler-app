export const reportReasons = {
  USER: {
    RULES: "Naruszenie Regulaminu",
    ABUSE: "Wulgaryzmy lub obraźliwe wypowiedzi",
    HARASSMENT: "Nękanie lub groźby",
    FRAUD: "Podszywanie się lub podejrzenie oszustwa",
    IMAGES: "Nieodpowiednie zdjęcie profilowe",
    OTHER: "Inny powód",
  },
  LISTING: {
    IMAGES: "Nieodpowiednie zdjęcia",
    PROHIBITED: "Niedozwolony przedmiot lub treść",
    MISLEADING: "Wprowadzający w błąd opis",
    COPYRIGHT: "Zdjęcia użyte bez zgody",
    COMMERCIAL: "Ogłoszenie komercyjne",
    OTHER: "Inny powód",
  },
} as const;

export const reviewOutcomes = {
  NO_ACTION: "Brak podstaw do działania",
  MODERATED: "Podjęto działania moderacyjne",
} as const;

export type ReportTarget = keyof typeof reportReasons;
export const REPORT_DESCRIPTION_MAX = 1500;
export const REPORT_DESCRIPTION_REQUIRED = "Opisz, co się stało.";
export const REPORT_DAILY_LIMIT = 10;

export function readReportTarget(type: unknown, id: unknown): { type: ReportTarget; id: string } | null {
  if ((type !== "USER" && type !== "LISTING") || typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return null;
  return { type, id };
}

export function reportHref(type: ReportTarget, id: string) {
  return "/report?" + new URLSearchParams({ type, id });
}

export function reportReasonLabel(type: ReportTarget, reason: string) {
  return (reportReasons[type] as Record<string, string>)[reason] ?? reason;
}