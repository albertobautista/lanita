"use client";

import { useRouter } from "next/navigation";

/** Dropdown that filters the transactions list by category, keeping the month and type in the URL. */
export function CategoryFilter({
  options,
  selected,
  params,
}: {
  options: { name: string; count: number }[];
  selected: string;
  params: Record<string, string>;
}) {
  const router = useRouter();
  return (
    <select
      className="catfilter"
      value={selected}
      aria-label="Filtrar por categoría"
      onChange={(e) => {
        const next = new URLSearchParams(params);
        if (e.target.value) next.set("category", e.target.value);
        router.push(`/transactions?${next}`);
      }}
    >
      <option value="">Todas las categorías</option>
      {options.map((o) => (
        <option key={o.name} value={o.name}>
          {o.name} ({o.count})
        </option>
      ))}
    </select>
  );
}
