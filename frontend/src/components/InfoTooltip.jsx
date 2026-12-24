import React, { useState } from "react";
import { HelpCircle } from "lucide-react";

export default function InfoTooltip({ text }) {
  const [open, setOpen] = useState(false);

  return (
    <span
      className="relative inline-flex items-center ml-1.5"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="text-faint hover:text-accent focus:outline-none transition-colors"
        aria-label="More information"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span className="absolute bottom-full left-1/2 z-40 mb-2 w-64 -translate-x-1/2 rounded-[12px] bg-raised p-3 text-[11.5px] leading-relaxed text-fg shadow-glow pointer-events-none border border-line-strong">
          {text}
        </span>
      )}
    </span>
  );
}
