"use client";

import { createContext, useContext } from "react";

type AkademikAccessValue = {
  canWrite: boolean;
};

const AkademikAccessContext = createContext<AkademikAccessValue>({ canWrite: true });

export function AkademikAccessProvider({
  canWrite,
  children,
}: {
  canWrite: boolean;
  children: React.ReactNode;
}) {
  return (
    <AkademikAccessContext.Provider value={{ canWrite }}>
      {children}
    </AkademikAccessContext.Provider>
  );
}

export function useAkademikWrite(): boolean {
  return useContext(AkademikAccessContext).canWrite;
}
