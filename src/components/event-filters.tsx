"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";

type Facets = {
  locations: string[];
  modes: string[];
  tags: string[];
};

const MODE_LABEL: Record<string, string> = {
  inperson: "In-person",
  virtual: "Virtual",
  hybrid: "Hybrid",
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
  const location = params.get("location") ?? "all";
  const mode = params.get("mode") ?? "all";
  const tag = params.get("tag") ?? "all";
  const anyActive =
    q || location !== "all" || mode !== "all" || tag !== "all";

  return (
    <div className="grid gap-4 md:grid-cols-[1fr_auto_auto_auto_auto]">
      <div className="space-y-1.5">
        <Label htmlFor="q">Search</Label>
        <Input
          id="q"
          defaultValue={q}
          placeholder="Event, description, place, tag…"
          onChange={(e) => update("q", e.target.value)}
        />
      </div>
      <SelectField
        label="Location"
        placeholder="All locations"
        value={location}
        options={facets.locations.map((o) => ({ value: o, label: o }))}
        onChange={(v) => update("location", v)}
      />
      <SelectField
        label="Mode"
        placeholder="Any mode"
        value={mode}
        options={facets.modes.map((o) => ({ value: o, label: MODE_LABEL[o] ?? o }))}
        onChange={(v) => update("mode", v)}
      />
      <SelectField
        label="Tag"
        placeholder="Any tag"
        value={tag}
        options={facets.tags.map((o) => ({ value: o, label: o }))}
        onChange={(v) => update("tag", v)}
      />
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
  placeholder,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select value={value} onValueChange={(v) => onChange(v ?? "all")}>
        <SelectTrigger className="min-w-[12rem]">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{placeholder}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
