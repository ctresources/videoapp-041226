// Video Language choices (Settings → Content Preferences). Since 2026-12-04
// every writer follows it (lib/api/writer-rules.ts) and captions are heard in
// it. Every one is a language the video's voice can speak.

export interface Language {
  code: string;         // Saved on profiles.preferred_language
  label: string;        // Display name
  flag: string;         // Emoji flag
  scriptLocale: string; // How the writers are told the language
  /** Speech-to-text code, when it differs from `code`. */
  stt?: string;
}

export const SUPPORTED_LANGUAGES: Language[] = [
  { code: "en", label: "English",    flag: "🇺🇸", scriptLocale: "American English" },
  { code: "es", label: "Spanish",    flag: "🇪🇸", scriptLocale: "Latin American Spanish" },
  { code: "es-MX", label: "Spanish (Mexico)", flag: "🇲🇽", scriptLocale: "Mexican Spanish", stt: "es" },
  { code: "fr", label: "French",     flag: "🇫🇷", scriptLocale: "French" },
  { code: "pt", label: "Portuguese", flag: "🇧🇷", scriptLocale: "Brazilian Portuguese" },
  { code: "de", label: "German",     flag: "🇩🇪", scriptLocale: "German" },
  { code: "it", label: "Italian",    flag: "🇮🇹", scriptLocale: "Italian" },
  { code: "pl", label: "Polish",     flag: "🇵🇱", scriptLocale: "Polish" },
  { code: "hi", label: "Hindi",      flag: "🇮🇳", scriptLocale: "Hindi" },
  { code: "ja", label: "Japanese",   flag: "🇯🇵", scriptLocale: "Japanese" },
  { code: "ko", label: "Korean",     flag: "🇰🇷", scriptLocale: "Korean" },
  { code: "zh", label: "Chinese",    flag: "🇨🇳", scriptLocale: "Mandarin Chinese" },
  { code: "ar", label: "Arabic",     flag: "🇸🇦", scriptLocale: "Modern Standard Arabic" },
  { code: "ru", label: "Russian",    flag: "🇷🇺", scriptLocale: "Russian" },
  { code: "tr", label: "Turkish",    flag: "🇹🇷", scriptLocale: "Turkish" },
  { code: "vi", label: "Vietnamese", flag: "🇻🇳", scriptLocale: "Vietnamese" },
  { code: "tl", label: "Tagalog",    flag: "🇵🇭", scriptLocale: "Filipino Tagalog" },
  { code: "zh-HK", label: "Cantonese", flag: "🇭🇰", scriptLocale: "Cantonese, written in Traditional Chinese characters", stt: "yue" },
  { code: "sw", label: "Swahili",    flag: "🇰🇪", scriptLocale: "Swahili as spoken in Kenya" },
  { code: "ht", label: "Haitian Creole", flag: "🇭🇹", scriptLocale: "Haitian Creole" },
  { code: "am", label: "Amharic",    flag: "🇪🇹", scriptLocale: "Amharic, in Ge'ez script" },
  { code: "so", label: "Somali",     flag: "🇸🇴", scriptLocale: "Somali" },
];

export const DEFAULT_LANGUAGE = SUPPORTED_LANGUAGES[0]; // English

export function getLanguage(code: string | null | undefined): Language {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? DEFAULT_LANGUAGE;
}

/** The speech-to-text language for captions. */
export function sttLanguage(code: string | null | undefined): string {
  const l = getLanguage(code);
  return l.stt ?? l.code;
}
