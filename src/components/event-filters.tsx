"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";

type Facets = {
  locations: string[];
  modes: string[];
  tags: string[];
  artists: string[];
};

const MODE_LABEL: Record<string, string> = {
  inperson: "In-person",
  virtual: "Virtual",
  hybrid: "Hybrid",
};

const RADIUS_OPTIONS = ["10", "25", "50", "100", "250"];
const DEFAULT_RADIUS = "50";

export function EventFilters({ facets }: { facets: Facets }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const qParam = params.get("q") ?? "";
  const [text, setText] = useState(qParam);
  // Keep the (controlled) search field in sync when the query changes outside
  // typing — Reset, tag links, or browser back/forward — so it can't go stale.
  useEffect(() => {
    setText(qParam);
  }, [qParam]);

  const apply = useCallback(
    (updates: Record<string, string>) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(updates)) {
        if (!value || value === "all") next.delete(key);
        else next.set(key, value);
      }
      startTransition(() => {
        router.replace(next.toString() ? `/?${next}` : "/");
      });
    },
    [params, router],
  );

  const update = useCallback(
    (key: string, value: string) => apply({ [key]: value }),
    [apply],
  );

  const clear = () => {
    setGeoError(null);
    setText("");
    startTransition(() => router.replace("/"));
  };

  const q = qParam;
  const location = params.get("location") ?? "all";
  const mode = params.get("mode") ?? "all";
  const tag = params.get("tag") ?? "all";
  const artist = params.get("artist") ?? "all";
  const nearActive = Boolean(params.get("lat") && params.get("lng"));
  const radius = params.get("radius") ?? DEFAULT_RADIUS;
  const anyActive =
    q ||
    location !== "all" ||
    mode !== "all" ||
    tag !== "all" ||
    artist !== "all" ||
    nearActive;

  const toggleNearMe = () => {
    setGeoError(null);
    if (nearActive) {
      apply({ lat: "", lng: "", radius: "" });
      return;
    }
    if (!("geolocation" in navigator)) {
      setGeoError("Geolocation is not available in this browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        apply({
          lat: pos.coords.latitude.toFixed(4),
          lng: pos.coords.longitude.toFixed(4),
          radius,
        });
      },
      () => {
        setLocating(false);
        setGeoError("Couldn't get your location.");
      },
      { maximumAge: 60_000, timeout: 10_000 },
    );
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-4 md:grid-cols-[1fr_auto_auto_auto_auto_auto]">
        <div className="space-y-1.5">
          <Label htmlFor="q">Search</Label>
          <Input
            id="q"
            value={text}
            placeholder="Event, artist, place, tag…"
            onChange={(e) => {
              setText(e.target.value);
              update("q", e.target.value);
            }}
          />
        </div>
        <SelectField
          label="Artist"
          placeholder="Any artist"
          value={artist}
          options={facets.artists.map((o) => ({ value: o, label: o }))}
          onChange={(v) => update("artist", v)}
        />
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
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={nearActive ? "default" : "outline"}
          size="sm"
          onClick={toggleNearMe}
          disabled={locating || pending}
        >
          {locating ? "Locating…" : nearActive ? "Near me ✓" : "Near me"}
        </Button>
        {nearActive ? (
          <div className="flex items-center gap-2">
            <Label className="text-sm text-muted-foreground">Within</Label>
            <Select value={radius} onValueChange={(v) => update("radius", v ?? DEFAULT_RADIUS)}>
              <SelectTrigger className="h-8 min-w-[7rem]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {RADIUS_OPTIONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r} km
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        {geoError ? (
          <span className="text-sm text-muted-foreground">{geoError}</span>
        ) : null}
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
