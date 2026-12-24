"use client";

import { useState } from "react";

/** Copies `text` to the clipboard (the script or the key on /widget), with a short "Copiado" confirmation. */
export function CopyButton({ text, label, className = "btn" }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? "Copiado ✓" : label}
    </button>
  );
}
