"use client";

import { useEffect, useState } from "react";
import { todayISO } from "@/lib/periods";

/** Christmas season in Mexico: from December 1 through Día de Reyes (January 6). */
export function isChristmasSeason(date: string) {
  const md = date.slice(5);
  return md >= "12-01" || md <= "01-06";
}

function greeting(date: string) {
  const md = date.slice(5);
  if (md === "12-24" || md === "12-25") return "¡Feliz Navidad!";
  if (md === "12-31" || md === "01-01") return "¡Feliz año nuevo!";
  return null;
}

/** Decided on the client so the season follows the real date, never a cached render. */
function useSeasonDate() {
  const [date, setDate] = useState<string | null>(null);
  useEffect(() => {
    const forced = new URLSearchParams(window.location.search).get("season");
    setDate(forced === "xmas" ? "2026-12-25" : todayISO());
  }, []);
  return date && isChristmasSeason(date) ? date : null;
}

// Fixed positions so the flakes look scattered without random values.
const FLAKES = [
  [4, 0, 9, 3], [11, 4.5, 12, 2], [19, 2, 10, 4], [27, 6.5, 13, 2], [34, 1, 11, 3],
  [42, 5, 14, 2], [49, 3, 10, 4], [57, 7, 12, 3], [64, 0.5, 13, 2], [71, 4, 11, 3],
  [78, 2.5, 14, 2], [85, 6, 10, 4], [92, 1.5, 12, 3], [97, 5.5, 13, 2],
] as const;

/** A tiny hat on the logo, a greeting on the 24–25 and 31–1, and a few flakes at the top. */
export function SeasonBrand() {
  const date = useSeasonDate();
  if (!date) return null;
  const text = greeting(date);
  return (
    <>
      <svg className="season-hat" viewBox="0 0 24 20" aria-hidden="true">
        <path d="M3 15 C6 6 12 1 18 3 C20 4 21 7 21 10 L19 11 C18 8 16 7 14 8 C11 10 9 13 8 16 Z" fill="#c0392b" />
        <rect x="1.5" y="14" width="10" height="4" rx="2" fill="#fff" stroke="#e5e5e5" strokeWidth="0.6" />
        <circle cx="20.5" cy="11.5" r="2.4" fill="#fff" stroke="#e5e5e5" strokeWidth="0.6" />
      </svg>
      {text && <span className="season-greeting">{text}</span>}
    </>
  );
}

export function Snowfall() {
  const date = useSeasonDate();
  if (!date) return null;
  return (
    <div className="snow" aria-hidden="true">
      {FLAKES.map(([left, delay, duration, size], i) => (
        <i
          key={i}
          style={{ left: `${left}%`, animationDelay: `-${delay}s`, animationDuration: `${duration}s`, width: size, height: size }}
        />
      ))}
    </div>
  );
}
