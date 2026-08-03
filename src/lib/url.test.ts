import { describe, expect, it } from "vitest";
import { safeHref } from "./url";

describe("safeHref", () => {
  it("passes through http(s) links", () => {
    expect(safeHref("https://artist.example/page")).toBe(
      "https://artist.example/page",
    );
    expect(safeHref("http://artist.example")).toBe("http://artist.example");
  });

  it("drops dangerous, non-navigable, or unknown schemes", () => {
    expect(safeHref("javascript:alert(1)")).toBeUndefined();
    expect(safeHref("data:text/html,<script>alert(1)</script>")).toBeUndefined();
    expect(safeHref("vbscript:msgbox(1)")).toBeUndefined();
    expect(
      safeHref("at://did:plc:abc/app.bsky.actor.profile/self"),
    ).toBeUndefined();
  });

  it("drops empty, nullish, and unparseable values", () => {
    expect(safeHref(undefined)).toBeUndefined();
    expect(safeHref(null)).toBeUndefined();
    expect(safeHref("")).toBeUndefined();
    expect(safeHref("not a url")).toBeUndefined();
  });
});
