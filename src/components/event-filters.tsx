"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";

type Facets = {
  genres: string[];
  cities: string[];
  venues: string[];
};

export function EventFilters({ facets }: { facets: Facets }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const update = useCallback(
    (key: string, value: string) => {
      const next = new URLSearchParams(params.toString());
      if (!value || value === "all") next.delete(key);
      else next.set(key, value);
      startTransition(() => {
        router.replace(next.toString() ? `/?${next}` : "/");
      });
    },
    [params, router],
  );

  const clear = () => {
    startTransition(() => router.replace("/"));
  };

  const q = params.get("q") ?? "";
  const genre = params.get("genre") ?? "all";
  const city = params.get("city") ?? "all";
  const venue = params.get("venue") ?? "all";
  const anyActive = q || genre !== "all" || city !== "all" || venue !== "all";

  return (
    <div className="grid gap-4 md:grid-cols-[1fr_auto_auto_auto_auto]">
      <div className="space-y-1.5">
        <Label htmlFor="q">Search</Label>
        <Input
          id="q"
          defaultValue={q}
          placeholder="Artist, title, city…"
          onChange={(e) => update("q", e.target.value)}
        />
      </div>
      <SelectField label="Genre" value={genre} options={facets.genres} onChange={(v) => update("genre", v)} />
      <SelectField label="City" value={city} options={facets.cities} onChange={(v) => update("city", v)} />
      <SelectField label="Venue" value={venue} options={facets.venues} onChange={(v) => update("venue", v)} />
      <div className="flex items-end">
        <Button variant="outline" onClick={clear} disabled={!anyActive || pending}>
          Reset
        </Button>
      </div>
    </div>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={(v) => onChange(v ?? "all")}>
        <SelectTrigger className="min-w-[10rem]">
          <SelectValue placeholder={`All ${label.toLowerCase()}s`} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All {label.toLowerCase()}s</SelectItem>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
