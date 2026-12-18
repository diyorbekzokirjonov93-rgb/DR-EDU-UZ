import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { messages, phase1Messages, type Language, type MessageKey } from './messages';

type LocaleContextValue = { language: Language; setLanguage: (language: Language) => void; t: (key: MessageKey) => string };
const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => {
    const saved = localStorage.getItem('eduvia-language');
    return saved === 'uz' || saved === 'ru' ? saved : 'en';
  });
  const setLanguage = (next: Language) => { localStorage.setItem('eduvia-language', next); setLanguageState(next); };
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const value = useMemo(() => ({ language, setLanguage, t: (key: MessageKey) => key in phase1Messages[language] ? phase1Messages[language][key as keyof typeof phase1Messages.en] : messages[language][key as keyof typeof messages.en] }), [language]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const value = useContext(LocaleContext);
  if (!value) throw new Error('useLocale must be used within LocaleProvider');
  return value;
}
