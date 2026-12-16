import React, { createContext, useContext } from 'react';

interface UIContextValue {
  openSettings: () => void;
}

const UIContext = createContext<UIContextValue | null>(null);
UIContext.displayName = 'ShifenUIContext';

export function UIProvider({ openSettings, children }: { openSettings: () => void; children: React.ReactNode }) {
  return <UIContext.Provider value={{ openSettings }}>{children}</UIContext.Provider>;
}

export function useUI(): UIContextValue {
  const ctx = useContext(UIContext);
  if (!ctx) return { openSettings: () => undefined };
  return ctx;
}
